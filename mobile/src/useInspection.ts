import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import * as FileSystem from 'expo-file-system';
import * as Location from 'expo-location';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, DriveHubMobileClient } from './api';
import { Draft, MANDATORY_ANGLES, PhotoAngle, PhotoJob, emptyDraft, specComplete } from './types';

const DRAFT_KEY = '@drivehub/inspection_draft_v2';

async function currentPosition() {
  try {
    const permission = await Location.requestForegroundPermissionsAsync();
    if (!permission.granted) return {};
    const fix =
      (await Location.getLastKnownPositionAsync({ maxAge: 120000 })) ??
      (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
    return {
      latitude: fix.coords.latitude,
      longitude: fix.coords.longitude,
      accuracy: fix.coords.accuracy ?? undefined,
    };
  } catch {
    return {};
  }
}

/**
 * The inspection draft and its upload queue. Both live in AsyncStorage, so closing the app or
 * losing the signal costs nothing: uploading resumes on the next start or reconnect (REQ-3.3).
 */
export function useInspection(client: DriveHubMobileClient, signedIn: boolean, forcedOffline: boolean) {
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [loaded, setLoaded] = useState(false);
  const [connected, setConnected] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const busy = useRef(false);
  const online = connected && !forcedOffline;

  useEffect(() => {
    AsyncStorage.getItem(DRAFT_KEY)
      .then((raw) => raw && setDraft({ ...emptyDraft(), ...(JSON.parse(raw) as Draft) }))
      .finally(() => setLoaded(true));
    return NetInfo.addEventListener((state) => setConnected(state.isConnected !== false));
  }, []);

  useEffect(() => {
    if (loaded) void AsyncStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  }, [draft, loaded]);

  const update = useCallback((patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch })), []);

  const patchPhoto = useCallback((angle: PhotoAngle, patch: Partial<PhotoJob>) => {
    setDraft((d) => {
      const job = d.photos[angle];
      return job ? { ...d, photos: { ...d.photos, [angle]: { ...job, ...patch } } } : d;
    });
  }, []);

  const addPhoto = useCallback(async (angle: PhotoAngle, sourceUri: string) => {
    const folder = `${FileSystem.documentDirectory}inspection/`;
    await FileSystem.makeDirectoryAsync(folder, { intermediates: true });
    const uri = `${folder}${angle}-${Date.now()}.jpg`;
    await FileSystem.copyAsync({ from: sourceUri, to: uri });
    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists) throw new Error('The photo could not be saved.');
    const job: PhotoJob = {
      angle,
      uri,
      sizeBytes: info.size,
      capturedAt: new Date().toISOString(),
      ...(await currentPosition()),
      status: 'queued',
      progress: 0,
    };
    setDraft((d) => ({
      ...d,
      photos: { ...d.photos, [angle]: job },
      damages: d.damages.filter((x) => !(x.angle === angle && x.source === 'AI')),
    }));
  }, []);

  const reset = useCallback(async () => {
    await FileSystem.deleteAsync(`${FileSystem.documentDirectory}inspection/`, { idempotent: true });
    setDraft(emptyDraft());
  }, []);

  const retry = useCallback(() => {
    setNotice(null);
    setDraft((d) => ({
      ...d,
      photos: Object.fromEntries(
        Object.entries(d.photos).map(([k, p]) => [k, p?.status === 'error' ? { ...p, status: 'queued' } : p])
      ) as Draft['photos'],
    }));
    setRetryTick((t) => t + 1);
  }, []);

  // A lost connection leaves jobs queued; try again shortly while the radio reports a signal
  useEffect(() => {
    const timer = setInterval(() => setRetryTick((t) => t + 1), 20000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!loaded || !signedIn || !online || busy.current || !specComplete(draft.spec)) return;
    const next = MANDATORY_ANGLES.map((a) => draft.photos[a.id]).find((p) => p?.status === 'queued');
    if (!next || !draft.spec) return;

    const spec = draft.spec;
    busy.current = true;
    (async () => {
      try {
        // Photos taken offline are attached to a vehicle record once the network is back
        let vehicleId = draft.vehicleId;
        if (!vehicleId) {
          const vehicle = await client.registerVehicle(draft.vin, spec, Number(draft.mileageKm) || 0, draft.notes);
          if (vehicle.status === 'IN_AUCTION' || vehicle.status === 'SOLD') {
            throw new ApiError('This VIN is already listed or sold.', 409);
          }
          vehicleId = vehicle.id;
          update({ vehicleId });
        }

        if (!next.uploaded) {
          await client.uploadPhoto(
            next,
            vehicleId,
            (ticket) => patchPhoto(next.angle, { ticket }),
            (progress) => patchPhoto(next.angle, { progress })
          );
          patchPhoto(next.angle, { uploaded: true, progress: 1 });
        }

        const result = await client.analyzePhoto(next, vehicleId, draft.plateBlur);
        const stamp = Date.now();
        setDraft((d) => ({
          ...d,
          damages: [
            ...d.damages.filter((x) => !(x.angle === next.angle && x.source === 'AI')),
            ...(result.damages ?? []).map((x, i) => ({
              ...x,
              id: `${next.angle}-${stamp}-${i}`,
              angle: next.angle,
              confirmedByInspector: null,
            })),
          ],
        }));
        patchPhoto(next.angle, {
          status: 'done',
          uploaded: true,
          error: undefined,
          warning: result.quality?.warnings?.[0],
          inferenceTimeSec: result.inferenceTimeSec,
          modelVersion: result.modelVersion,
        });
        setNotice(null);
      } catch (err) {
        if (err instanceof ApiError) {
          patchPhoto(next.angle, { status: 'error', error: err.message });
          setNotice(err.message);
        } else {
          setNotice('Connection lost. Uploading resumes automatically.');
          // Stay blocked until the next tick so a dead link is not hammered
          await new Promise((resolve) => setTimeout(resolve, 5000));
        }
      } finally {
        busy.current = false;
        setDraft((d) => ({ ...d }));
      }
    })();
  }, [loaded, signedIn, online, draft, retryTick, client, update, patchPhoto]);

  return { draft, loaded, online, notice, setNotice, update, setDraft, addPhoto, reset, retry };
}

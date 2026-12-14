import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as ImagePicker from 'expo-image-picker';
import Svg, { Rect, Text as SvgText } from 'react-native-svg';
import { DriveHubMobileClient, Session, TwoFactorChallenge } from './src/api';
import { useInspection } from './src/useInspection';
import {
  CHECKLIST_ITEMS,
  ChecklistStatus,
  DAMAGE_TYPES,
  DamageType,
  MANDATORY_ANGLES,
  PhotoAngle,
  emptySpec,
  specComplete,
  validateIso3779Vin,
} from './src/types';

const NEXT_STATUS: Record<ChecklistStatus, ChecklistStatus> = { OK: 'ATTENTION', ATTENTION: 'FAIL', FAIL: 'OK' };

export default function App() {
  const [apiUrl, setApiUrl] = useState('http://10.0.2.2:8000');
  const [session, setSession] = useState<Session | null>(null);
  const lost = useRef(() => {});
  const client = useRef(new DriveHubMobileClient(null, () => lost.current())).current;

  const [email, setEmail] = useState('inspector@gallery-lefkosa.com');
  const [password, setPassword] = useState('');
  const [twoFactor, setTwoFactor] = useState<TwoFactorChallenge | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [offlineMode, setOfflineMode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [price, setPrice] = useState<number | null>(null);
  const [manualPanel, setManualPanel] = useState('');
  const [manualAngle, setManualAngle] = useState<PhotoAngle>('front');
  const [manualType, setManualType] = useState<DamageType>('SCRATCH');

  const inspection = useInspection(client, Boolean(session), offlineMode);
  const { draft, online, notice, setNotice, update, setDraft, addPhoto, reset, retry } = inspection;

  lost.current = () => {
    setSession(null);
    setNotice('Your session ended. Sign in again; the draft is kept.');
  };

  // A stored session lets an inspector keep working in a yard with no signal
  useEffect(() => {
    DriveHubMobileClient.restore().then((stored) => {
      if (!stored) return;
      client.session = stored;
      setApiUrl(stored.baseUrl);
      setSession(stored);
    });
  }, [client]);

  const vinValidation = useMemo(() => validateIso3779Vin(draft.vin), [draft.vin]);
  const photos = MANDATORY_ANGLES.map((a) => ({ ...a, job: draft.photos[a.id] }));
  const captured = photos.filter((p) => p.job).length;
  const analysed = photos.filter((p) => p.job?.status === 'done');
  const pending = draft.damages.filter((d) => d.confirmedByInspector === null).length;
  const failed = photos.filter((p) => p.job?.status === 'error').length;

  useEffect(() => {
    if (!session || !online || !draft.spec || !specComplete(draft.spec)) return;
    let cancelled = false;
    client
      .previewValuation(draft.spec, Number(draft.mileageKm) || 0, draft.damages)
      .then((value) => !cancelled && setPrice(value))
      .catch(() => !cancelled && setPrice(null));
    return () => {
      cancelled = true;
    };
  }, [client, session, online, draft.spec, draft.mileageKm, draft.damages]);

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setNotice(null);
    try {
      await task();
    } catch (err) {
      setNotice((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = () =>
    run(async () => {
      if (twoFactor) {
        const verified = await client.completeTwoFactorLogin(apiUrl, twoFactor.challengeToken, totpCode.trim());
        setTwoFactor(null);
        setTotpCode('');
        setSession(verified);
        return;
      }
      const res = await client.login(apiUrl, email.trim(), password);
      if ('requiresTwoFactor' in res) {
        setTwoFactor(res);
        setTotpCode('');
        return;
      }
      setSession(res);
    });

  const handleLogout = () => run(async () => {
    await client.logout();
    setSession(null);
  });

  const handleDecode = () =>
    run(async () => {
      const vin = draft.vin.trim().toUpperCase();
      try {
        if (!online) throw new Error('offline');
        const decoded = await client.decodeVin(vin);
        const manual = decoded.source === 'WMI_FALLBACK';
        update({
          vin,
          needsManualEntry: manual,
          spec: { ...decoded, year: decoded.year ? String(decoded.year) : '' },
          step: manual ? 1 : 2,
        });
        if (manual) setNotice('No decoder knows this VIN. Enter the details by hand.');
      } catch (err) {
        update({ vin, needsManualEntry: true, spec: draft.spec ?? emptySpec() });
        setNotice(`Decoder unavailable (${(err as Error).message}). Enter the details by hand.`);
      }
    });

  const changeVin = (value: string) => {
    const next = value.toUpperCase();
    if (captured === 0) {
      update({ vin: next, spec: null, needsManualEntry: false, vehicleId: null });
      return;
    }
    Alert.alert('Start a new inspection?', 'Changing the VIN discards the photos taken so far.', [
      { text: 'Keep', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => void reset().then(() => update({ vin: next })) },
    ]);
  };

  const handleCapture = (angle: PhotoAngle) =>
    run(async () => {
      const camera = await ImagePicker.requestCameraPermissionsAsync();
      const shot = camera.granted
        ? await ImagePicker.launchCameraAsync({ quality: 0.75 }).catch(() =>
            ImagePicker.launchImageLibraryAsync({ quality: 0.75 })
          )
        : await ImagePicker.launchImageLibraryAsync({ quality: 0.75 });
      if (!shot.canceled && shot.assets[0]) await addPhoto(angle, shot.assets[0].uri);
    });

  const confirmDamage = (id: string, confirmed: boolean) =>
    setDraft((d) => ({
      ...d,
      damages: d.damages.map((x) => (x.id === id ? { ...x, confirmedByInspector: confirmed } : x)),
    }));

  const addManualDamage = () => {
    if (!manualPanel.trim()) {
      setNotice('Name the damaged panel first.');
      return;
    }
    setDraft((d) => ({
      ...d,
      damages: [
        ...d.damages,
        {
          id: `manual-${Date.now()}`,
          angle: manualAngle,
          panel: manualPanel.trim(),
          type: manualType,
          confidence: 1,
          bbox: { x: 45, y: 45, width: 12, height: 11 },
          source: 'MANUAL',
          confirmedByInspector: true,
          estimatedDeductionGbp: DAMAGE_TYPES.find((t) => t.id === manualType)?.deductionGbp ?? 200,
        },
      ],
    }));
    setManualPanel('');
  };

  const blocker = !online
    ? 'Finalizing needs a connection'
    : analysed.length < 8
    ? `${8 - analysed.length} angle(s) not yet uploaded and analysed`
    : pending > 0
    ? `Accept or reject ${pending} AI finding(s)`
    : null;

  const handleFinalize = () =>
    run(async () => {
      if (!draft.vehicleId || blocker) return;
      const total = analysed.reduce((sum, p) => sum + (p.job?.inferenceTimeSec ?? 0), 0);
      const suggested = await client.completeInspection({
        vehicleId: draft.vehicleId,
        mileageKm: Number(draft.mileageKm) || 0,
        notes: draft.notes,
        plateBlurEnabled: draft.plateBlur,
        inferenceTimeSec: Number((total / analysed.length).toFixed(2)),
        modelVersion: analysed[0]?.job?.modelVersion,
        checklist: draft.checklist,
        damages: draft.damages,
      });
      await reset();
      setPrice(null);
      setNotice(`Report published · suggested price £${suggested.toLocaleString()}`);
    });

  const spec = draft.spec;
  const canCapture = vinValidation.valid && specComplete(spec) && draft.mileageKm !== '';

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <View style={styles.headerRow}>
          <View style={styles.headerText}>
            <Text style={styles.brandTag}>DRIVEHUB · FIELD INSPECTOR</Text>
            <Text style={styles.title}>{session ? session.label : 'Inspector sign-in'}</Text>
          </View>
          {session && (
            <TouchableOpacity
              style={[styles.netPill, !online && styles.netPillOffline]}
              onPress={() => setOfflineMode((v) => !v)}
            >
              <Text style={styles.netPillText}>{online ? 'ONLINE' : 'OFFLINE'}</Text>
            </TouchableOpacity>
          )}
        </View>

        {notice && (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>{notice}</Text>
          </View>
        )}

        {!session ? (
          <View style={styles.card}>
            {!twoFactor ? (
              <>
                <Text style={styles.label}>API Endpoint</Text>
                <TextInput style={styles.input} value={apiUrl} onChangeText={setApiUrl} autoCapitalize="none" />
                <Text style={styles.label}>Inspector Email</Text>
                <TextInput style={styles.input} value={email} onChangeText={setEmail} autoCapitalize="none" />
                <Text style={styles.label}>Password</Text>
                <TextInput style={styles.input} value={password} onChangeText={setPassword} secureTextEntry />
              </>
            ) : (
              <>
                <Text style={styles.sectionTitle}>Two-factor verification (RFC 6238)</Text>
                {twoFactor.setupRequired && twoFactor.secret && (
                  <Text style={styles.helper}>Authenticator Base32 key: {twoFactor.secret}</Text>
                )}
                <Text style={styles.label}>6-digit code</Text>
                <TextInput
                  style={styles.input}
                  value={totpCode}
                  onChangeText={(v) => setTotpCode(v.replace(/\D/g, '').slice(0, 6))}
                  keyboardType="numeric"
                  maxLength={6}
                />
                <TouchableOpacity style={styles.secondaryBtn} onPress={() => setTwoFactor(null)}>
                  <Text style={styles.secondaryBtnText}>Back to sign-in</Text>
                </TouchableOpacity>
              </>
            )}
            <TouchableOpacity style={styles.primaryBtn} onPress={handleLogin} disabled={busy}>
              <Text style={styles.primaryBtnText}>
                {busy ? 'Signing in…' : twoFactor ? 'Verify 2FA code' : 'Sign in'}
              </Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            {/* 3-step flow (NFR-USE1) */}
            <View style={styles.stepBar}>
              {([1, 2, 3] as const).map((id) => (
                <TouchableOpacity
                  key={id}
                  style={[styles.stepTab, draft.step === id && styles.stepTabActive]}
                  disabled={id > 1 && !canCapture}
                  onPress={() => update({ step: id })}
                >
                  <Text style={[styles.stepTabText, draft.step === id && styles.stepTabTextActive]}>
                    {id === 1 ? '1. VIN' : id === 2 ? '2. Photos' : '3. Review'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {draft.step === 1 && (
              <View style={styles.card}>
                <Text style={styles.label}>VIN (ISO 3779)</Text>
                <TextInput
                  style={styles.input}
                  value={draft.vin}
                  maxLength={17}
                  autoCapitalize="characters"
                  onChangeText={changeVin}
                />
                <Text style={[styles.helper, !vinValidation.valid && styles.helperErr]}>
                  {vinValidation.valid ? 'VIN format is valid' : vinValidation.reason}
                </Text>

                <Text style={styles.label}>Odometer (km)</Text>
                <TextInput
                  style={styles.input}
                  value={draft.mileageKm}
                  keyboardType="numeric"
                  onChangeText={(mileageKm) => update({ mileageKm })}
                />
                <Text style={styles.label}>Inspector notes</Text>
                <TextInput style={styles.input} value={draft.notes} onChangeText={(notes) => update({ notes })} />

                {spec && draft.needsManualEntry && (
                  <>
                    {(['make', 'model', 'year', 'engine'] as const).map((key) => (
                      <TextInput
                        key={key}
                        style={styles.input}
                        value={spec[key]}
                        editable={!draft.vehicleId}
                        placeholder={key.toUpperCase()}
                        placeholderTextColor="#6f6f69"
                        keyboardType={key === 'year' ? 'numeric' : 'default'}
                        onChangeText={(value) => update({ spec: { ...spec, [key]: value } })}
                      />
                    ))}
                  </>
                )}
                {spec && !draft.needsManualEntry && (
                  <Text style={styles.sectionTitle}>
                    {spec.year} {spec.make} {spec.model}
                  </Text>
                )}

                <TouchableOpacity
                  style={[styles.secondaryBtn, !vinValidation.valid && styles.btnDisabled]}
                  onPress={handleDecode}
                  disabled={busy || !vinValidation.valid}
                >
                  <Text style={styles.secondaryBtnText}>Decode VIN</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.primaryBtn, !canCapture && styles.btnDisabled]}
                  onPress={() => update({ step: 2 })}
                  disabled={!canCapture}
                >
                  <Text style={styles.primaryBtnText}>Continue to photos →</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.secondaryBtn} onPress={handleLogout}>
                  <Text style={styles.secondaryBtnText}>Sign out</Text>
                </TouchableOpacity>
              </View>
            )}

            {draft.step === 2 && (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>
                  Captured {captured}/8 · analysed {analysed.length}/8
                </Text>
                <View style={styles.angleGrid}>
                  {photos.map(({ id, label, job }) => (
                    <TouchableOpacity
                      key={id}
                      style={[styles.angleBtn, job?.status === 'done' && styles.angleBtnDone]}
                      onPress={() => handleCapture(id)}
                      disabled={busy}
                    >
                      <Text style={[styles.angleBtnText, job?.status === 'done' && styles.angleBtnTextDone]}>
                        {job?.status === 'done' ? '✓ ' : ''}
                        {label}
                      </Text>
                      {job && job.status !== 'done' && (
                        <Text style={styles.angleBtnText}>
                          {job.status === 'error' ? 'failed' : `queued ${Math.round(job.progress * 100)}%`}
                        </Text>
                      )}
                      {job?.warning && <Text style={styles.helperErr}>check quality</Text>}
                    </TouchableOpacity>
                  ))}
                </View>
                <TouchableOpacity
                  style={styles.secondaryBtn}
                  onPress={() => update({ plateBlur: !draft.plateBlur })}
                >
                  <Text style={styles.secondaryBtnText}>Plate and face blur: {draft.plateBlur ? 'ON' : 'OFF'}</Text>
                </TouchableOpacity>
                {failed > 0 && (
                  <TouchableOpacity style={styles.secondaryBtn} onPress={retry}>
                    <Text style={styles.secondaryBtnText}>Retry {failed} failed upload(s)</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity style={styles.primaryBtn} onPress={() => update({ step: 3 })}>
                  <Text style={styles.primaryBtnText}>Review findings →</Text>
                </TouchableOpacity>
              </View>
            )}

            {draft.step === 3 && (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Damage ({draft.damages.length})</Text>
                <View style={styles.svgStage}>
                  <Svg width="100%" height={150} viewBox="0 0 100 60">
                    <Rect x="12" y="20" width="76" height="24" rx="6" fill="#2c2c29" />
                    {draft.damages
                      .filter((d) => d.confirmedByInspector !== false)
                      .map((d) => (
                        <React.Fragment key={d.id}>
                          <Rect
                            x={d.bbox.x}
                            y={d.bbox.y * 0.6}
                            width={d.bbox.width}
                            height={d.bbox.height * 0.6}
                            fill="rgba(56, 189, 248, 0.18)"
                            stroke="#38bdf8"
                            strokeWidth="0.9"
                          />
                          <SvgText x={d.bbox.x} y={d.bbox.y * 0.6 - 1} fill="#f5f5f3" fontSize="3">
                            {d.type}
                          </SvgText>
                        </React.Fragment>
                      ))}
                  </Svg>
                </View>

                {draft.damages.map((d) => (
                  <View key={d.id} style={styles.damageRow}>
                    <View style={styles.headerText}>
                      <Text style={[styles.damageLabel, d.confirmedByInspector === false && styles.struck]}>
                        {d.type} · {d.panel}
                      </Text>
                      <Text style={styles.damageDeduct}>
                        −£{d.estimatedDeductionGbp} ·{' '}
                        {d.source === 'MANUAL' ? 'manual' : `${Math.round(d.confidence * 100)}%`}
                        {d.confirmedByInspector === null ? ' · awaiting review' : ''}
                      </Text>
                    </View>
                    <TouchableOpacity style={styles.choice} onPress={() => confirmDamage(d.id, true)}>
                      <Text style={d.confirmedByInspector ? styles.helper : styles.label}>✓</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.choice} onPress={() => confirmDamage(d.id, false)}>
                      <Text style={d.confirmedByInspector === false ? styles.helperErr : styles.label}>✕</Text>
                    </TouchableOpacity>
                  </View>
                ))}

                <TextInput
                  style={styles.input}
                  value={manualPanel}
                  onChangeText={setManualPanel}
                  placeholder="Manual damage: panel name"
                  placeholderTextColor="#6f6f69"
                />
                <View style={styles.stepBar}>
                  <TouchableOpacity
                    style={styles.stepTab}
                    onPress={() => {
                      const index = MANDATORY_ANGLES.findIndex((a) => a.id === manualAngle);
                      setManualAngle(MANDATORY_ANGLES[(index + 1) % MANDATORY_ANGLES.length].id);
                    }}
                  >
                    <Text style={styles.stepTabText}>{manualAngle}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.stepTab}
                    onPress={() => {
                      const index = DAMAGE_TYPES.findIndex((t) => t.id === manualType);
                      setManualType(DAMAGE_TYPES[(index + 1) % DAMAGE_TYPES.length].id);
                    }}
                  >
                    <Text style={styles.stepTabText}>{manualType}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.stepTab} onPress={addManualDamage}>
                    <Text style={styles.stepTabTextActive}>+ Add</Text>
                  </TouchableOpacity>
                </View>

                <Text style={styles.sectionTitle}>Condition checklist</Text>
                {CHECKLIST_ITEMS.map((item) => {
                  const entry = draft.checklist[item.id];
                  const set = (patch: Partial<typeof entry>) =>
                    update({ checklist: { ...draft.checklist, [item.id]: { ...entry, ...patch } } });
                  return (
                    <View key={item.id}>
                      <TouchableOpacity style={styles.damageRow} onPress={() => set({ status: NEXT_STATUS[entry.status] })}>
                        <Text style={styles.damageLabel}>{item.label}</Text>
                        <Text style={entry.status === 'OK' ? styles.helper : styles.damageDeduct}>{entry.status}</Text>
                      </TouchableOpacity>
                      {entry.status !== 'OK' && (
                        <TextInput
                          style={styles.input}
                          value={entry.note}
                          maxLength={300}
                          onChangeText={(note) => set({ note })}
                          placeholder={`${item.label} note`}
                          placeholderTextColor="#6f6f69"
                        />
                      )}
                    </View>
                  );
                })}

                <View style={styles.valuationBox}>
                  <Text style={styles.label}>Suggested valuation (from the server)</Text>
                  <Text style={styles.priceValue}>{price === null ? '—' : `£${price.toLocaleString()}`}</Text>
                </View>

                {blocker && <Text style={styles.helperErr}>{blocker}</Text>}
                <TouchableOpacity
                  style={[styles.primaryBtn, (busy || Boolean(blocker)) && styles.btnDisabled]}
                  onPress={handleFinalize}
                  disabled={busy || Boolean(blocker)}
                >
                  <Text style={styles.primaryBtnText}>{busy ? 'Publishing…' : 'Confirm and publish report ✓'}</Text>
                </TouchableOpacity>
              </View>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  headerText: { flex: 1 },
  struck: { textDecorationLine: 'line-through', opacity: 0.6 },
  choice: { minWidth: 40, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  safe: { flex: 1, backgroundColor: '#121211' },
  container: { padding: 16, gap: 12 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  brandTag: { color: '#38bdf8', fontSize: 11, fontWeight: '700', letterSpacing: 1 },
  title: { color: '#f5f5f3', fontSize: 17, fontWeight: '700', marginTop: 2 },
  netPill: {
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: '#1f2e22',
    justifyContent: 'center',
  },
  netPillOffline: { backgroundColor: '#3a2814' },
  netPillText: { color: '#f5f5f3', fontSize: 11, fontWeight: '700' },
  banner: {
    backgroundColor: '#1a1a18',
    borderColor: '#0ea5e9',
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
  },
  bannerText: { color: '#f5f5f3', fontSize: 12 },
  card: {
    backgroundColor: '#1a1a18',
    borderColor: '#2c2c29',
    borderWidth: 1,
    borderRadius: 10,
    padding: 14,
    gap: 10,
  },
  stepBar: { flexDirection: 'row', gap: 6 },
  stepTab: {
    flex: 1,
    minHeight: 44,
    backgroundColor: '#1a1a18',
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#2c2c29',
  },
  stepTabActive: { borderColor: '#38bdf8', backgroundColor: '#0c2438' },
  stepTabText: { color: '#9c9c96', fontSize: 11, fontWeight: '600' },
  stepTabTextActive: { color: '#f5f5f3' },
  sectionTitle: { color: '#f5f5f3', fontSize: 13, fontWeight: '700' },
  label: { color: '#a3a39d', fontSize: 11, fontWeight: '600' },
  helper: { color: '#4ade80', fontSize: 11 },
  helperErr: { color: '#f87171' },
  input: {
    minHeight: 44,
    backgroundColor: '#121211',
    borderColor: '#32322f',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    color: '#f5f5f3',
    fontSize: 14,
  },
  angleGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  angleBtn: {
    width: '48%',
    minHeight: 48,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#454540',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#121211',
  },
  angleBtnDone: { borderStyle: 'solid', borderColor: '#22c55e', backgroundColor: '#152619' },
  angleBtnText: { color: '#c7c7c1', fontSize: 12, fontWeight: '600' },
  angleBtnTextDone: { color: '#4ade80' },
  svgStage: {
    backgroundColor: '#121211',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#2c2c29',
    overflow: 'hidden',
  },
  damageRow: {
    minHeight: 44,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#121211',
    borderWidth: 1,
    borderColor: '#2c2c29',
  },
  damageLabel: { color: '#f5f5f3', fontSize: 12, fontWeight: '500' },
  damageDeduct: { color: '#f59e0b', fontSize: 12, fontWeight: '700' },
  valuationBox: {
    padding: 12,
    borderRadius: 8,
    backgroundColor: '#121211',
    borderColor: '#2c2c29',
    borderWidth: 1,
  },
  priceValue: { color: '#f5f5f3', fontSize: 24, fontWeight: '800', marginTop: 2 },
  primaryBtn: {
    minHeight: 48,
    borderRadius: 8,
    backgroundColor: '#0ea5e9',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  btnDisabled: { opacity: 0.45 },
  primaryBtnText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  secondaryBtn: {
    minHeight: 44,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#3f3f3a',
    backgroundColor: '#121211',
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: { color: '#e4e4df', fontSize: 12, fontWeight: '600' },
});

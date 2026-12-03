'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * REQ-7.4: one shared Reverb (Pusher protocol) connection. Messages only signal that something
 * changed; data is always re-read through the authenticated API, which keeps polling as fallback.
 */
const WS_URL = process.env.NEXT_PUBLIC_WS_URL;

type Subscriber = { onChange: () => void; onStatus: (connected: boolean) => void };
const subscribers = new Set<Subscriber>();

let socket: WebSocket | null = null;
let connected = false;
let retryTimer: number | undefined;

function setConnected(value: boolean) {
  connected = value;
  subscribers.forEach((s) => s.onStatus(value));
}

function connect() {
  if (!WS_URL || socket || subscribers.size === 0) return;
  const ws = new WebSocket(WS_URL);
  socket = ws;

  ws.onmessage = (evt) => {
    try {
      const frame = JSON.parse(evt.data);
      if (frame.event === 'pusher:connection_established') {
        ws.send(JSON.stringify({ event: 'pusher:subscribe', data: { channel: 'auctions' } }));
      } else if (frame.event === 'pusher:ping') {
        ws.send(JSON.stringify({ event: 'pusher:pong', data: {} }));
      } else if (frame.event === 'pusher_internal:subscription_succeeded') {
        setConnected(true);
      } else if (frame.event === 'auction.updated') {
        subscribers.forEach((s) => s.onChange());
      }
    } catch {
      // ignore malformed frames
    }
  };

  ws.onclose = () => {
    if (socket !== ws) return;
    socket = null;
    setConnected(false);
    window.clearTimeout(retryTimer);
    retryTimer = window.setTimeout(connect, 5000);
  };
}

function disconnect() {
  window.clearTimeout(retryTimer);
  const ws = socket;
  socket = null;
  connected = false;
  ws?.close();
}

/** Calls onChange whenever an auction changes. Returns whether the live socket is up. */
export function useAuctionSocket(onChange: () => void, enabled = true): boolean {
  const [isConnected, setIsConnected] = useState(false);
  const handler = useRef(onChange);
  handler.current = onChange;

  useEffect(() => {
    if (!enabled) return;
    const subscriber: Subscriber = { onChange: () => handler.current(), onStatus: setIsConnected };
    subscribers.add(subscriber);
    setIsConnected(connected);
    connect();
    return () => {
      subscribers.delete(subscriber);
      if (subscribers.size === 0) disconnect();
    };
  }, [enabled]);

  return isConnected;
}

// Хук: подписка на панель + реактивный статус соединения + snapshot/event колбэки.
import { useCallback, useEffect, useRef, useState } from 'react';
import { PanelSocket } from './ws';
import type { Panel, WsEnvelope } from '@shared/dto';

export function usePanelSocket(
  panel: Panel,
  handlers: {
    onSnapshot: (revision: number, payload: unknown) => void;
    onEvent: (envelope: WsEnvelope) => void;
    onHeartbeat?: () => void;
    extra?: () => Record<string, unknown>;
  },
  deps: unknown[] = [],
): { connected: boolean; resubscribe: () => void; ping: () => void } {
  const [connected, setConnected] = useState(false);
  const ref = useRef<PanelSocket | null>(null);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    const socket = new PanelSocket(panel, {
      onSnapshot: (r, p) => handlersRef.current.onSnapshot(r, p),
      onEvent: (e) => handlersRef.current.onEvent(e),
      onHeartbeat: () => handlersRef.current.onHeartbeat?.(),
      onStatus: setConnected,
      extra: () => handlersRef.current.extra?.() ?? {},
    });
    ref.current = socket;
    socket.connect();
    return () => {
      socket.close();
      ref.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel, ...deps]);

  const resubscribe = useCallback(() => ref.current?.resubscribe(), []);
  const ping = useCallback(() => ref.current?.ping(), []);
  return { connected, resubscribe, ping };
}

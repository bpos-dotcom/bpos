"use client";
/**
 * Mensajes de WhatsApp sin leer en este equipo: los pone al día
 * components/wa/WaWatcher.tsx (aviso de la nube y una revisión cada rato) y
 * los usa el menú lateral para que «WhatsApp» parpadee con su número.
 */
import { useEffect, useState } from "react";

export type WaUnread = {
  /** Chats con mensajes sin leer */
  chats: number;
  /** Mensajes sin leer en total */
  messages: number;
  /** Clientes que el bot pasó a una persona */
  attention: { phone: string; name: string }[];
};

const EVENT = "bpos:wa-unread";
let current: WaUnread = { chats: 0, messages: 0, attention: [] };

export function getWaUnread() {
  return current;
}

export function setWaUnread(next: WaUnread) {
  current = next;
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENT));
}

export function useWaUnread() {
  const [state, setState] = useState<WaUnread>(current);
  useEffect(() => {
    const sync = () => setState(getWaUnread());
    sync();
    window.addEventListener(EVENT, sync);
    return () => window.removeEventListener(EVENT, sync);
  }, []);
  return state;
}

import { useEffect, useState } from 'react';

export interface EmailPerson {
  email: string;
  name: string;
}

export interface OpenEmail {
  threadId: string;
  subject: string;
  /** Primero remitentes (el más reciente delante) y después destinatarios. */
  people: EmailPerson[];
}

const GMAIL_ORIGIN = 'https://mail.google.com';

function parseOpenEmail(raw: any): OpenEmail | null {
  if (!raw || !Array.isArray(raw.people)) return null;
  const people = raw.people
    .filter((p: any) => typeof p?.email === 'string' && p.email.includes('@'))
    .map((p: any) => ({ email: p.email, name: typeof p.name === 'string' ? p.name : '' }));
  return { threadId: String(raw.threadId || ''), subject: String(raw.subject || ''), people };
}

/** Correo abierto en Gmail (lo envía public/gmail-open.js); null fuera de Gmail o sin correo abierto. */
export function useOpenEmail(): OpenEmail | null {
  const [openEmail, setOpenEmail] = useState<OpenEmail | null>(null);

  useEffect(() => {
    if (window.parent === window) return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent || event.origin !== GMAIL_ORIGIN) return;
      if (event.data?.action === 'openEmail') setOpenEmail(parseOpenEmail(event.data.email));
    };
    window.addEventListener('message', onMessage);
    window.parent.postMessage({ action: 'requestOpenEmail' }, '*');
    return () => window.removeEventListener('message', onMessage);
  }, []);

  return openEmail;
}

/** Participantes ajenos al dominio del usuario: los posibles contactos de Holded. */
export function externalPeople(openEmail: OpenEmail | null, ownEmail: string): EmailPerson[] {
  const ownDomain = ownEmail.split('@')[1]?.toLowerCase();
  return (openEmail?.people || []).filter(p => p.email.split('@')[1] !== ownDomain);
}

/** Asunto sin los prefijos de respuesta o reenvío ("Re:", "RV:", "Fwd:"…). */
export const cleanSubject = (subject: string) =>
  subject.replace(/^(\s*(re|rv|fw|fwd|reenv)\s*:)+/i, '').trim();

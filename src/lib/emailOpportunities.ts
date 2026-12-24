import { useCallback, useEffect, useRef, useState } from 'react';
import { contactsService, crmService } from '../services/holded';

interface EmailOpportunities {
  contacts: any[];
  deals: any[];
}

// Cada consulta gasta llamadas de la licencia de Holded (1 + 1 por contacto): se reutiliza 10 min.
const CACHE_TTL = 10 * 60_000;
// Margen para no consultar los correos por los que solo se pasa de largo.
const DEBOUNCE_MS = 500;
const MAX_CONTACTS = 3;
const cache = new Map<string, { at: number; data: EmailOpportunities }>();

async function fetchByEmail(apiKey: string, email: string): Promise<EmailOpportunities> {
  const contacts = (await contactsService.findByEmail(apiKey, email)).slice(0, MAX_CONTACTS);
  const lists = await Promise.all(contacts.map(c => crmService.getLeadsByContact(apiKey, c.id)));
  // Una oportunidad puede estar ligada a la vez a la persona y a su empresa
  const deals = new Map<string, any>();
  lists.flat().forEach(d => deals.set(d.id, d));
  // Primero las abiertas; dentro de cada grupo, las más recientes
  const sorted = [...deals.values()].sort((a, b) =>
    Number(a.status !== 0) - Number(b.status !== 0) || String(b.createdAt).localeCompare(String(a.createdAt)));
  return { contacts, deals: sorted };
}

/** Contactos de Holded con ese correo y sus oportunidades (de cualquier embudo y estado). */
export function useEmailOpportunities(apiKey: string, email: string | null) {
  const [state, setState] = useState<{ email: string; data: EmailOpportunities } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const emailRef = useRef(email);
  emailRef.current = email;

  useEffect(() => {
    setError(null);
    if (!apiKey || !email) return;
    const cached = cache.get(email);
    if (cached && Date.now() - cached.at < CACHE_TTL) {
      setState({ email, data: cached.data });
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const data = await fetchByEmail(apiKey, email);
        cache.set(email, { at: Date.now(), data });
        if (!cancelled) setState({ email, data });
      } catch (e: any) {
        if (!cancelled) setError(e?.message || 'No se pudo consultar Holded');
      }
    }, DEBOUNCE_MS);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [apiKey, email, attempt]);

  const reload = useCallback(() => {
    if (emailRef.current) cache.delete(emailRef.current);
    setState(null);
    setAttempt(n => n + 1);
  }, []);

  /** Aplica un cambio ya guardado en Holded a todos los correos consultados, sin volver a pedirlos. */
  const update = useCallback((fn: (d: EmailOpportunities, email: string) => EmailOpportunities) => {
    cache.forEach((entry, key) => cache.set(key, { ...entry, data: fn(entry.data, key) }));
    setState(prev => {
      const entry = prev && cache.get(prev.email);
      return entry ? { email: prev.email, data: entry.data } : prev;
    });
  }, []);

  // Mientras llega la respuesta no se enseñan los datos del correo anterior
  const data = state && state.email === email ? state.data : null;
  return { data, loading: Boolean(email) && !data && !error, error, reload, update };
}

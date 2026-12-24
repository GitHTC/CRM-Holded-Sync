const chromeObj = typeof window !== 'undefined' ? (window as any).chrome : undefined;
const isExtension = chromeObj && chromeObj.runtime && chromeObj.runtime.id;
// Las rutas se construyen siempre contra el gateway seguro (nunca directamente contra Holded).
// En la extensión la petición la firma el service worker con el token de Google del usuario.
const BASE_URL = '/api/holded';

// --- HOLDED API V2 MAPPERS ---

function mapContactToV1(contact: any): any {
  if (!contact) return contact;
  return {
    ...contact,
    customId: contact.custom_id || contact.customId,
    vatNumber: contact.vat_number || contact.vatNumber,
    tradeName: contact.trade_name || contact.tradeName,
    isPerson: contact.is_person !== undefined ? contact.is_person : contact.isPerson,
    billAddress: contact.bill_address || contact.billAddress,
    createdAt: contact.created_at || contact.createdAt,
    updatedAt: contact.updated_at || contact.updatedAt
  };
}

function mapContactToV2Payload(contact: any): any {
  if (!contact) return contact;
  const payload: any = {
    name: contact.name?.trim()
  };
  
  if (contact.code && contact.code.trim()) payload.code = contact.code.trim();
  if ((contact.vat_number || contact.vatNumber) && (contact.vat_number || contact.vatNumber).trim()) {
    payload.vat_number = (contact.vat_number || contact.vatNumber).trim();
  }
  if ((contact.trade_name || contact.tradeName) && (contact.trade_name || contact.tradeName).trim()) {
    payload.trade_name = (contact.trade_name || contact.tradeName).trim();
  }
  if (contact.is_person !== undefined) {
    payload.is_person = Boolean(contact.is_person);
  } else if (contact.isperson !== undefined) {
    payload.is_person = Boolean(contact.isperson);
  } else if (contact.isPerson !== undefined) {
    payload.is_person = Boolean(contact.isPerson);
  }
  
  if (contact.email && contact.email.trim()) payload.email = contact.email.trim();
  if (contact.phone && contact.phone.trim()) payload.phone = contact.phone.trim();
  if (contact.mobile && contact.mobile.trim()) payload.mobile = contact.mobile.trim();
  if (contact.website && contact.website.trim()) payload.website = contact.website.trim();
  if (contact.type) payload.type = contact.type;

  const addr = contact.bill_address || contact.billAddress;
  if (addr && (addr.address || addr.city || addr.postal_code || addr.postalCode || addr.province || addr.country)) {
    payload.bill_address = {
      address: addr.address || null,
      city: addr.city || null,
      postal_code: addr.postal_code || addr.postalCode || null,
      province: addr.province || null,
      country: addr.country || null,
      country_code: addr.country_code || addr.countryCode || null,
      info: addr.info || null
    };
  }

  return payload;
}

const mapFunnelStage = (stage: any) => ({
  ...stage,
  stageId: stage.id || stage.stageId,
  id: stage.id || stage.stageId
});

const mapFunnel = (funnel: any) => ({
  ...funnel,
  stages: Array.isArray(funnel.stages) ? funnel.stages.map(mapFunnelStage) : [],
  members: Array.isArray(funnel.members) ? funnel.members : [],
  lostReasons: Array.isArray(funnel.lost_reasons) ? funnel.lost_reasons : [],
  rottingDays: funnel.rotting_days ?? null,
  archivedAt: funnel.archived_at ?? null,
  customFields: Array.isArray(funnel.custom_fields) ? funnel.custom_fields : []
});

// CRM v2 (Oportunidades v2) -> forma interna que usa la vista ("lead"; status 0 abierta, 1 ganada, 2 perdida)
function mapDealToLead(d: any): any {
  if (!d) return d;
  const status = d.status === 'won' ? 1 : d.status === 'lost' ? 2 : 0;
  const company = d.company || null;
  const person = d.person || null;
  return {
    id: d.id,
    name: d.name,
    funnelId: d.funnel_id,
    stageId: d.stage_id,
    status,
    value: Number(d.amount) || 0,
    currency: d.currency || 'EUR',
    dueDate: d.expected_close_date || null,
    contactId: (company && company.id) || (person && person.id) || null,
    contactName: (company && company.name) || (person && person.name) || '',
    companyId: company ? company.id : null,
    companyName: company ? company.name : '',
    personId: person ? person.id : null,
    personName: person ? person.name : '',
    userId: d.owner ? d.owner.id : null,
    ownerName: d.owner ? d.owner.name : '',
    tags: Array.isArray(d.tags) ? d.tags : [],
    hot: Boolean(d.hot),
    probability: d.probability ?? null,
    lostReasonId: d.lost_reason_id ?? null,
    lostNote: d.lost_note ?? null,
    closedAt: d.closed_at ?? null,
    createdAt: d.created_at,
    stageEnteredAt: d.stage_entered_at,
    isRotting: Boolean(d.is_rotting),
    customFields: d.custom_fields && !Array.isArray(d.custom_fields) ? d.custom_fields : {},
    ownCustomFields: Array.isArray(d.own_custom_fields) ? d.own_custom_fields : []
  };
}

// Formulario interno -> cuerpo de la API (solo envía lo definido)
function mapLeadToDealPayload(l: any): any {
  const p: any = {};
  if (l.name !== undefined) p.name = l.name;
  if (l.funnelId !== undefined) p.funnel_id = l.funnelId;
  if (l.stageId !== undefined) p.stage_id = l.stageId;
  if (l.value !== undefined && l.value !== '') p.amount = String(Number(l.value) || 0);
  if (l.currency !== undefined) p.currency = l.currency;
  if (l.dueDate !== undefined) p.expected_close_date = l.dueDate ? new Date(l.dueDate).toISOString() : null;
  if (l.ownerId !== undefined) p.owner_id = l.ownerId || null;
  if (l.companyId !== undefined) p.company_id = l.companyId || null;
  if (l.personId !== undefined) p.person_id = l.personId || null;
  if (l.tags !== undefined) p.tags = l.tags;
  if (l.hot !== undefined) p.hot = Boolean(l.hot);
  if (l.probability !== undefined) p.probability = l.probability === '' || l.probability === null ? null : Number(l.probability);
  return p;
}

// --- CORE FETCH FUNCTION ---

// El parámetro `_session` se conserva por compatibilidad con los servicios existentes;
// ya NO es una clave de Holded: la autenticación la gestiona el gateway.
export async function fetchHolded(url: string, _session: string, options: RequestInit = {}): Promise<any> {
  const headers = new Headers(options.headers);
  headers.set('Accept', 'application/json');
  // Solo en desarrollo local (servidor con DEV_AUTH_EMAIL); en producción lo ignora el servidor.
  if (!isExtension) headers.set('Authorization', 'Bearer dev');
  if (options.method && options.method !== 'GET' && !headers.has('Content-Type')) {
     headers.set('Content-Type', 'application/json');
  }

  const isRead = !options.method || options.method === 'GET';

  // Route fetch via background in Chrome Extension context to avoid CORS
  const chrome = (window as any).chrome;
  if (isExtension && chrome && chrome.runtime && chrome.runtime.sendMessage) {
    const headersObj: Record<string, string> = {};
    headers.forEach((value, key) => {
      headersObj[key] = value;
    });

    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({
        action: 'gatewayFetch',
        path: url,
        options: {
          method: options.method || 'GET',
          headers: headersObj,
          body: options.body
        }
      }, (response: any) => {
        const lastErr = chrome.runtime.lastError;
        if (lastErr) {
          reject(new Error(`Extension connection error: ${lastErr.message}`));
          return;
        }
        if (!response) {
          reject(new Error('No response from background proxy'));
          return;
        }

        // Solo los rechazos del propio gateway cierran la sesión, no los permisos que deniegue Holded
        if (response.status === 401 || response.status === 403 && /Tu dominio no tiene acceso|no está dado de alta como empleado/.test(response.text || '')) {
          window.dispatchEvent(new CustomEvent('segurnube:auth-expired'));
        }
        if (!response.ok) {
          if (response.status === 404 && isRead) {
            resolve([]); // Return empty array on 404 for compatibility
            return;
          }
          let errMsg = response.text || '';
          try {
            const errJson = JSON.parse(response.text);
            if (errJson.detail) errMsg = errJson.detail;
            else if (errJson.info) errMsg = errJson.info;
            else if (errJson.message) errMsg = errJson.message;
            else if (errJson.title) errMsg = errJson.title;
          } catch(e) {}
          if (typeof errMsg === 'string' && (errMsg.includes('<html') || errMsg.includes('<!DOCTYPE'))) {
            errMsg = response.status === 403 
              ? 'Acceso denegado (403 Forbidden). No tienes permisos para esta operación.'
              : `Error HTTP ${response.status}`;
          }
          reject(new Error(`Holded API Error ${response.status}: ${errMsg || response.statusText}`));
          return;
        }

        if (!response.text) {
          resolve({});
          return;
        }

        try {
          resolve(JSON.parse(response.text));
        } catch (e) {
          if (response.text.trim().startsWith('<')) {
            console.error('HTML Response error:', response.text.substring(0, 500));
            reject(new Error(`The server returned an HTML error page. First chars: ${response.text.substring(0, 50)}`));
            return;
          }
          reject(new Error(`Failed to parse JSON: ${e instanceof Error ? e.message : String(e)}`));
        }
      });
    });
  }

  const response = await fetch(url, {
    ...options,
    headers,
  });

  if (!response.ok) {
    if (response.status === 404 && isRead) return []; // Some Holded endpoints return 404 when empty
    const errText = await response.text();
    let errMsg = errText || '';
    try {
      const errJson = JSON.parse(errText);
      if (errJson.detail) errMsg = errJson.detail;
      else if (errJson.info) errMsg = errJson.info;
      else if (errJson.message) errMsg = errJson.message;
      else if (errJson.title) errMsg = errJson.title;
    } catch(e) {}
    if (typeof errMsg === 'string' && (errMsg.includes('<html') || errMsg.includes('<!DOCTYPE'))) {
      errMsg = response.status === 403 
        ? 'Acceso denegado (403 Forbidden). No tienes permisos para esta operación.'
        : `Error HTTP ${response.status}`;
    }
    throw new Error(`Holded API Error ${response.status}: ${errMsg || response.statusText}`);
  }

  const text = await response.text();
  if (!text) return {};
  
  try {
    return JSON.parse(text);
  } catch (e) {
    if (text.trim().startsWith('<')) {
      console.error('HTML Response error:', text.substring(0, 500));
      throw new Error(`The server returned an HTML error page instead of JSON. First chars: ${text.substring(0, 50)}`);
    }
    throw new Error(`Failed to parse JSON response: ${e instanceof Error ? e.message : String(e)}. Response was: ${text.substring(0, 100)}`);
  }
}

// --- SERVICES ---

export const contactsService = {
  getContacts: async (apiKey: string, params?: { 
    phone?: string; 
    mobile?: string; 
    email?: string; 
    code?: string; 
    custom_id?: string; 
    limit?: number; 
    cursor?: string;
    fetchAll?: boolean;
  }) => {
    // Default: fetch single page of 100 contacts unless fetchAll is explicitly true
    if (params?.fetchAll !== true) {
      let url = `${BASE_URL}/v2/contacts`;
      const searchParams = new URLSearchParams({ limit: '100' });
      if (params?.phone) searchParams.set('phone', params.phone);
      if (params?.mobile) searchParams.set('mobile', params.mobile);
      if (params?.email) searchParams.set('email', params.email);
      if (params?.code) searchParams.set('code', params.code);
      if (params?.custom_id) searchParams.set('custom_id', params.custom_id);
      if (params?.limit) searchParams.set('limit', String(params.limit));
      if (params?.cursor) searchParams.set('cursor', params.cursor);
      const queryStr = searchParams.toString();
      if (queryStr) url += `?${queryStr}`;

      const res = await fetchHolded(url, apiKey);
      const rawItems = res && res.items ? res.items : (Array.isArray(res) ? res : []);
      const items = rawItems.map(mapContactToV1);
      (items as any).cursor = res?.cursor || null;
      (items as any).hasMore = Boolean(res?.has_more);
      return items;
    }

    // Explicit fetchAll: safety limited to 5 pages (500 contacts) with duplicate protection
    let allItems: any[] = [];
    const seenContactIds = new Set<string>();
    let cursor: string | null = null;
    let hasMore = true;
    let pageCount = 0;
    const maxPages = 5;

    while (hasMore && pageCount < maxPages) {
      let url = `${BASE_URL}/v2/contacts?limit=100`;
      if (params?.phone) url += `&phone=${encodeURIComponent(params.phone)}`;
      if (params?.mobile) url += `&mobile=${encodeURIComponent(params.mobile)}`;
      if (params?.email) url += `&email=${encodeURIComponent(params.email)}`;
      if (params?.code) url += `&code=${encodeURIComponent(params.code)}`;
      if (params?.custom_id) url += `&custom_id=${encodeURIComponent(params.custom_id)}`;
      if (cursor) url += `&cursor=${encodeURIComponent(cursor)}`;

      const res = await fetchHolded(url, apiKey);
      const items = res && res.items ? res.items : (Array.isArray(res) ? res : []);
      
      let newCount = 0;
      for (const item of items) {
        if (item.id && !seenContactIds.has(item.id)) {
          seenContactIds.add(item.id);
          allItems.push(item);
          newCount++;
        }
      }

      if (items.length < 100 || newCount === 0 || !res?.has_more || !res?.cursor || res.cursor === cursor) {
        hasMore = false;
        break;
      }

      cursor = res.cursor;
      pageCount++;
    }

    return allItems.map(mapContactToV1);
  },
  searchContacts: async (apiKey: string, query: { name: string; limit?: number; cursor?: string }) => {
    const searchTerm = (query.name || '').trim();
    if (!searchTerm) return [];

    const contactsMap = new Map<string, any>();

    // 1. Holded v2 endpoint for search by name / tradeName
    try {
      let url = `${BASE_URL}/v2/contacts/search?name=${encodeURIComponent(searchTerm)}`;
      if (query.limit) url += `&limit=${query.limit}`;
      if (query.cursor) url += `&cursor=${encodeURIComponent(query.cursor)}`;
      const res = await fetchHolded(url, apiKey);
      const rawItems = res && res.items ? res.items : (Array.isArray(res) ? res : []);
      for (const item of rawItems) {
        const mapped = mapContactToV1(item);
        contactsMap.set(mapped.id, mapped);
      }
    } catch (e) {
      console.warn('Holded v2 /contacts/search by name notice:', e);
    }

    // 2. Also search by code (CIF / NIF / DNI) if term is at least 2 characters
    if (searchTerm.length >= 2) {
      try {
        const codeRes = await fetchHolded(`${BASE_URL}/v2/contacts?code=${encodeURIComponent(searchTerm)}`, apiKey);
        const codeItems = codeRes && codeRes.items ? codeRes.items : (Array.isArray(codeRes) ? codeRes : []);
        for (const item of codeItems) {
          const mapped = mapContactToV1(item);
          contactsMap.set(mapped.id, mapped);
        }
      } catch (e) {
        // ignore
      }
    }

    // 3. Also search by email if term contains @
    if (searchTerm.includes('@')) {
      try {
        const emailRes = await fetchHolded(`${BASE_URL}/v2/contacts?email=${encodeURIComponent(searchTerm)}`, apiKey);
        const emailItems = emailRes && emailRes.items ? emailRes.items : (Array.isArray(emailRes) ? emailRes : []);
        for (const item of emailItems) {
          const mapped = mapContactToV1(item);
          contactsMap.set(mapped.id, mapped);
        }
      } catch (e) {
        // ignore
      }
    }

    // 4. Also search by phone or mobile if numeric
    const cleanDigits = searchTerm.replace(/[\s\-\+]/g, '');
    if (cleanDigits.length >= 6 && /^\d+$/.test(cleanDigits)) {
      try {
        const [phoneRes, mobileRes] = await Promise.all([
          fetchHolded(`${BASE_URL}/v2/contacts?phone=${encodeURIComponent(searchTerm)}`, apiKey).catch(() => null),
          fetchHolded(`${BASE_URL}/v2/contacts?mobile=${encodeURIComponent(searchTerm)}`, apiKey).catch(() => null),
        ]);
        const phoneItems = phoneRes && phoneRes.items ? phoneRes.items : [];
        const mobileItems = mobileRes && mobileRes.items ? mobileRes.items : [];
        for (const item of [...phoneItems, ...mobileItems]) {
          const mapped = mapContactToV1(item);
          contactsMap.set(mapped.id, mapped);
        }
      } catch (e) {
        // ignore
      }
    }

    const items = Array.from(contactsMap.values());
    (items as any).cursor = null;
    (items as any).hasMore = false;
    return items;
  },
  // El filtro `email` de Holded es por coincidencia exacta. Se vuelve a comprobar aquí para no
  // atribuir al correo un contacto ajeno si la API ignorase el filtro.
  findByEmail: async (apiKey: string, email: string): Promise<any[]> => {
    const wanted = email.trim().toLowerCase();
    const res = await fetchHolded(`${BASE_URL}/v2/contacts?limit=20&email=${encodeURIComponent(wanted)}`, apiKey);
    const items: any[] = res && res.items ? res.items : (Array.isArray(res) ? res : []);
    return items
      .filter(c => [c.email, ...(Array.isArray(c.extra_emails) ? c.extra_emails : [])]
        .some(e => String(e?.email ?? e ?? '').trim().toLowerCase() === wanted))
      .map(mapContactToV1);
  },
  createContact: async (apiKey: string, contact: any) => {
    return fetchHolded(`${BASE_URL}/v2/contacts`, apiKey, {
      method: 'POST',
      body: JSON.stringify(mapContactToV2Payload(contact))
    });
  }
};

export interface Page<T> { items: T[]; cursor: string | null; }
interface Ref { id: string; name: string; }
export interface DealNote { id: string; body: string; author: Ref; pinned: boolean; created_at: string; updated_at: string | null; }
export interface DealActivityInput {
  title: string;
  start_date_time: string;
  end_date_time: string | null;
  all_day: boolean;
  type_key: string | null;
  owner_id: string | null;
  contact_id: string | null;
  location: string | null;
  notes: string | null;
}
export interface DealActivity extends Omit<DealActivityInput, 'owner_id' | 'contact_id'> {
  id: string;
  status: 'pending' | 'done';
  owner: Ref | null;
  contact: Ref | null;
}

const dealUrl = (dealId: string) => `${BASE_URL}/v2/crm/deals/${dealId}`;
const pageQuery = (cursor?: string) => `limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
const toPage = (res: any): Page<any> => ({ items: res?.items || [], cursor: res?.has_more ? res.cursor || null : null });

export const crmService = {
  // ---- Embudos v2 (1 llamada; el gateway los cachea 30 min) ----
  getFunnels: async (apiKey: string) => {
    const res = await fetchHolded(`${BASE_URL}/v2/crm/funnels`, apiKey);
    const items = res && res.items ? res.items : (Array.isArray(res) ? res : []);
    return items.map(mapFunnel);
  },
  getFunnel: async (apiKey: string, funnelId: string) =>
    mapFunnel(await fetchHolded(`${BASE_URL}/v2/crm/funnels/${funnelId}`, apiKey)),
  createFunnel: async (apiKey: string, f: { name: string; stages: any[]; memberIds?: string[] }) =>
    fetchHolded(`${BASE_URL}/v2/crm/funnels`, apiKey, {
      method: 'POST',
      body: JSON.stringify({
        name: f.name,
        stages: f.stages.map(s => ({ id: s.id || null, name: s.name, probability: Number(s.probability) || 0, description: s.description || '' })),
        ...(f.memberIds ? { member_ids: f.memberIds } : {})
      })
    }),
  updateFunnel: async (apiKey: string, funnelId: string, f: { name?: string; stages?: any[]; memberIds?: string[]; rottingDays?: number | null }) =>
    fetchHolded(`${BASE_URL}/v2/crm/funnels/${funnelId}`, apiKey, {
      method: 'PATCH',
      body: JSON.stringify({
        ...(f.name !== undefined ? { name: f.name } : {}),
        ...(f.stages ? { stages: f.stages.map(s => ({ id: s.id || null, name: s.name, probability: Number(s.probability) || 0, description: s.description || '' })) } : {}),
        ...(f.memberIds ? { member_ids: f.memberIds } : {}),
        ...(f.rottingDays !== undefined ? { rotting_days: f.rottingDays } : {})
      })
    }),
  deleteFunnel: async (apiKey: string, funnelId: string, reassignToFunnelId?: string) =>
    fetchHolded(
      `${BASE_URL}/v2/crm/funnels/${funnelId}${reassignToFunnelId ? `?reassign_to_funnel_id=${encodeURIComponent(reassignToFunnelId)}` : ''}`,
      apiKey,
      { method: 'DELETE' }
    ),

  // ---- Oportunidades v2 ----
  // Una página = 1 llamada (máx. 100). Por defecto solo las abiertas (lo que se trabaja a diario);
  // ganadas/perdidas se piden aparte y con tope de páginas (las más recientes primero).
  getLeads: async (
    apiKey: string,
    opts: { status?: 'open' | 'won' | 'lost'; funnelId?: string; ownerId?: string; stageId?: string; search?: string; maxPages?: number } = {}
  ) => {
    const maxPages = opts.maxPages ?? 5;
    const out: any[] = [];
    const seen = new Set<string>();
    let cursor: string | null = null;
    for (let page = 0; page < maxPages; page++) {
      const q = new URLSearchParams({ limit: '100' });
      q.set('status', opts.status || 'open');
      if (opts.funnelId) q.set('funnel_id', opts.funnelId);
      if (opts.ownerId) q.set('owner_id', opts.ownerId);
      if (opts.stageId) q.set('stage_id', opts.stageId);
      if (opts.search) q.set('search', opts.search);
      if (cursor) q.set('cursor', cursor);
      const res: any = await fetchHolded(`${BASE_URL}/v2/crm/deals?${q}`, apiKey);
      const items: any[] = res && res.items ? res.items : (Array.isArray(res) ? res : []);
      let added = 0;
      for (const d of items) if (d.id && !seen.has(d.id)) { seen.add(d.id); out.push(d); added++; }
      if (!added || !res?.has_more || !res?.cursor || res.cursor === cursor) break;
      cursor = res.cursor;
    }
    return out.map(mapDealToLead);
  },
  getLead: async (apiKey: string, dealId: string) =>
    mapDealToLead(await fetchHolded(`${BASE_URL}/v2/crm/deals/${dealId}`, apiKey)),
  // Oportunidades en las que el contacto es la persona o la empresa, en cualquier embudo y estado (1 llamada).
  getLeadsByContact: async (apiKey: string, contactId: string): Promise<any[]> => {
    const res = await fetchHolded(`${BASE_URL}/v2/crm/deals?limit=100&contact_id=${encodeURIComponent(contactId)}`, apiKey);
    const items: any[] = res && res.items ? res.items : (Array.isArray(res) ? res : []);
    return items.map(mapDealToLead);
  },
  // Holded solo devuelve el id de la oportunidad creada: se lee después para tener todos sus datos.
  createLead: async (apiKey: string, lead: any) => {
    const payload = mapLeadToDealPayload(lead);
    const created = await fetchHolded(`${BASE_URL}/v2/crm/deals`, apiKey, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    // fetchHolded convierte un 404 (embudo, responsable o contacto inexistente) en una lista vacía
    if (!created?.id) throw new Error('Holded no encontró el embudo, el responsable o el contacto indicado');
    const deal = await fetchHolded(`${BASE_URL}/v2/crm/deals/${created.id}`, apiKey).catch(() => null);
    // Ya está creada: si falla la lectura se muestra lo enviado, sin dar error (evita duplicados al reintentar)
    if (!deal?.id) {
      const contact = { id: lead.companyId || lead.personId, name: lead.contactName };
      return mapDealToLead({ ...payload, id: created.id, status: 'open', [lead.companyId ? 'company' : 'person']: contact });
    }
    return mapDealToLead(deal);
  },
  updateLead: async (apiKey: string, dealId: string, lead: any) =>
    mapDealToLead(await fetchHolded(`${BASE_URL}/v2/crm/deals/${dealId}`, apiKey, {
      method: 'PATCH',
      body: JSON.stringify(mapLeadToDealPayload(lead))
    })),
  updateLeadStage: async (apiKey: string, dealId: string, stageId: string) =>
    fetchHolded(`${BASE_URL}/v2/crm/deals/${dealId}/move`, apiKey, {
      method: 'POST',
      body: JSON.stringify({ stage_id: stageId })
    }),
  winLead: async (apiKey: string, dealId: string) =>
    fetchHolded(`${BASE_URL}/v2/crm/deals/${dealId}/win`, apiKey, { method: 'POST', body: '{}' }),
  loseLead: async (apiKey: string, dealId: string, reasonId?: string | null, note?: string | null) =>
    fetchHolded(`${BASE_URL}/v2/crm/deals/${dealId}/lose`, apiKey, {
      method: 'POST',
      body: JSON.stringify({ lost_reason_id: reasonId || null, lost_note: note || null })
    }),
  reopenLead: async (apiKey: string, dealId: string) =>
    fetchHolded(`${BASE_URL}/v2/crm/deals/${dealId}/reopen`, apiKey, { method: 'POST', body: '{}' }),
  deleteLead: async (apiKey: string, dealId: string) =>
    fetchHolded(`${BASE_URL}/v2/crm/deals/${dealId}`, apiKey, { method: 'DELETE' }),

  // ---- Notas de una oportunidad (las más recientes primero) ----
  getNotes: async (apiKey: string, dealId: string, cursor?: string): Promise<Page<DealNote>> =>
    toPage(await fetchHolded(`${dealUrl(dealId)}/notes?${pageQuery(cursor)}`, apiKey)),
  addNote: async (apiKey: string, dealId: string, body: string) =>
    fetchHolded(`${dealUrl(dealId)}/notes`, apiKey, { method: 'POST', body: JSON.stringify({ body }) }),
  updateNote: async (apiKey: string, dealId: string, noteId: string, body: string) =>
    fetchHolded(`${dealUrl(dealId)}/notes/${noteId}`, apiKey, { method: 'PUT', body: JSON.stringify({ body }) }),
  deleteNote: async (apiKey: string, dealId: string, noteId: string) =>
    fetchHolded(`${dealUrl(dealId)}/notes/${noteId}`, apiKey, { method: 'DELETE' }),

  // ---- Actividades de una oportunidad (la clave necesita además el permiso «events») ----
  getActivities: async (apiKey: string, dealId: string, cursor?: string): Promise<Page<DealActivity>> =>
    toPage(await fetchHolded(`${dealUrl(dealId)}/activities?${pageQuery(cursor)}`, apiKey)),
  addActivity: async (apiKey: string, dealId: string, activity: DealActivityInput) =>
    fetchHolded(`${dealUrl(dealId)}/activities`, apiKey, { method: 'POST', body: JSON.stringify(activity) }),
  // PUT sustituye la actividad entera: hay que enviar también los campos que no cambian.
  updateActivity: async (apiKey: string, dealId: string, activityId: string, activity: DealActivityInput) =>
    fetchHolded(`${dealUrl(dealId)}/activities/${activityId}`, apiKey, { method: 'PUT', body: JSON.stringify(activity) }),
  setActivityDone: async (apiKey: string, dealId: string, activityId: string, done: boolean) =>
    fetchHolded(`${dealUrl(dealId)}/activities/${activityId}/status`, apiKey, { method: 'PATCH', body: JSON.stringify({ done }) }),
  deleteActivity: async (apiKey: string, dealId: string, activityId: string) =>
    fetchHolded(`${dealUrl(dealId)}/activities/${activityId}`, apiKey, { method: 'DELETE' })
};

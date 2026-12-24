# Segurnube · Holded CRM y Proyectos (extensión de Chrome)

Gestiona oportunidades (CRM), tareas y registro de tiempos de Holded desde Gmail, Chat, Calendar y Drive.

## Seguridad (v3)

```
Extensión ──(token de Google)──▶ Gateway (Cloud Run) ──(clave Holded)──▶ Holded
```

- **La clave API de Holded nunca llega al navegador.** Vive solo en el gateway (`HOLDED_API_KEY`, idealmente en Secret Manager).
- El usuario inicia sesión con su **cuenta de Google Workspace** (`chrome.identity`). El gateway verifica el token con Google, comprueba el dominio permitido y lo cruza con los empleados de Holded.
- El cliente solo recibe **su propio** registro de empleado: no se puede listar ni suplantar a otros usuarios.
- El gateway solo reenvía a Holded las rutas de CRM y Proyectos que usa la extensión.

## Aviso de registro de tiempo al enviar correos (Gmail)

Al enviar un correo, la extensión propone imputar tiempo a una tarea de Holded:

- Solo aparece cuando Gmail **confirma que el mensaje se ha enviado** (no en errores ni si se cancela con "Deshacer") y **nunca bloquea el envío**.
- Buscador de proyecto/tarea (solo proyectos y tareas abiertos), con tus **tareas recientes** y la **sugerida** según el asunto del correo.
- Tiempo sugerido según lo que tardaste en redactar (tramos de 5 min, máx. 60), editable; fecha y descripción (`Email: <asunto>`).
- Se puede **omitir** (Esc), **silenciar 1 h**, **no volver a mostrar**, o activar/desactivar en *Ajustes*.
- Solo con sesión iniciada. Funciona en Gmail web (no en móvil ni en otros clientes).

Código: `public/gmail-send.js` (detección) y `src/components/QuickLogView.tsx` (formulario).

## Oportunidades del correo abierto (Gmail, v3.2)

Con un correo abierto en Gmail y el panel en la pestaña *CRM*, la extensión busca en Holded el contacto del correo y muestra sus oportunidades de todos los embudos (abiertas, ganadas y perdidas):

- El contacto es el participante más reciente que no sea de tu dominio; si hay varios, se elige en un desplegable.
- **Nueva oportunidad** abre el formulario con el contacto y el asunto rellenados. Nada se crea hasta confirmarlo.
- Si ningún contacto de Holded tiene ese correo, se ofrece crearlo antes. Holded busca por **coincidencia exacta** del correo.
- Consumo: 1 llamada para buscar el contacto y 1 por cada contacto encontrado (máx. 3). Se reutiliza 10 min y no se consulta con el panel cerrado.
- Solo se leen direcciones, nombres y asunto, nunca el cuerpo del correo.

Código: `public/gmail-open.js` (lectura), `src/lib/emailOpportunities.ts` (consulta) y `src/components/EmailOpportunitiesCard.tsx` (tarjeta).

## Nuevo CRM y nuevos Proyectos de Holded (v3.3)

La extensión usa los endpoints que la [referencia de la API](https://www.holded.com/es/desarrolladores/referencia-api) marca como **«Nueva»**, no los de «Anterior» (que también están bajo `/v2`):

| Área | Ruta | Qué se puede hacer |
| --- | --- | --- |
| Embudos | `/v2/crm/funnels` | Crear, editar (etapas, miembros, días para estancarse) y eliminar, pasando sus oportunidades a otro |
| Oportunidades | `/v2/crm/deals` | Crear, editar, mover, ganar, perder con motivo, reabrir y eliminar. Campos personalizados: solo lectura |
| Actividades y notas | `/v2/crm/deals/{id}/activities` y `/notes` | Ver, crear, editar, eliminar y marcar actividades como hechas |
| Proyectos | `/v2/projects/projects` | Crear, editar, activar la facturación, resumen económico y eliminar |
| Tareas | `/v2/projects/tasks` | Crear, editar, subtareas, mover de proyecto, ver comentarios y eliminar. Estados, tipos, prioridades y etiquetas salen de los ajustes de la cuenta |
| Tiempos | `/v2/projects/time-entries` | Registrar, editar, eliminar y volver a enviar los devueltos |

Requisitos y límites de Holded:

- La cuenta debe tener **activados el nuevo CRM y los nuevos Proyectos**; si no, Holded responde 403.
- Permisos de la clave: `crm:funnels.read/write`, `crm:deals.read/write`, `events` (actividades), `projects:projects.read/write`, `projects:settings.read`, `projects:billing.read/write` y los de contactos y empleados. El resumen económico necesita además los de lectura de facturas y presupuestos de venta y de compras.
- La clave solo ve los **proyectos visibles para toda la cuenta**, no los privados.
- El tiempo se registra en proyectos con el **módulo de tiempo** activado y de los que la persona sea miembro. Entra directamente en revisión (o aprobado, si el proyecto no revisa tiempos).
- Cada usuario solo puede registrar, editar y borrar **su propio** tiempo; lo comprueba el gateway.
- Holded registra como **autor** de cada cambio al titular de la clave, y su API no permite indicar otro. Con la variable opcional `HOLDED_USER_KEYS` (JSON `{"correo": "clave"}`, como secreto) cada persona escribe con su propia clave, creada desde su usuario de Holded y con los mismos permisos de escritura. Quien no tenga clave propia usa la general, y el gateway añade su nombre al texto de las notas y actividades que crea.
- La API no permite cambiar la descripción ni las etiquetas de un proyecto, escribir comentarios en tareas ni volver a activar los módulos de trabajo y tiempo.

El gateway sigue aceptando las rutas de la API anterior porque las usa la versión 3.0.0 de la extensión. **Hay que desplegar el gateway antes de publicar la extensión.**

### Ahorro de llamadas a Holded (licencia: 30.000/mes)

- El gateway mantiene cachés compartidas (proyectos 1 h, tareas abiertas `TASKS_TTL_MIN` min, embudos 30 min, empleados 6 h) y las actualiza "en escritura" sin volver a pedir datos.
- Las tareas completadas (de un proyecto o propias) y las oportunidades ganadas/perdidas se cargan solo cuando se piden; los tiempos solo al abrir "Horas por día".
- Variables opcionales: `DAILY_CALL_LIMIT` (por defecto 1500 llamadas/día) y `TASKS_TTL_MIN` (por defecto 180). Contadores en `GET /api/usage`.

## Despliegue

1. **Rotar la clave de Holded** (la anterior estuvo publicada en el repositorio) y generar una nueva en Holded.
2. Desplegar el gateway (`npm run build && npm start`) en Cloud Run con las variables de `.env.example`
   (`HOLDED_API_KEY` como secreto, `ALLOWED_DOMAINS`, `GOOGLE_OAUTH_CLIENT_ID`).
3. En Google Cloud, crear un cliente OAuth de tipo **Extensión de Chrome** con el ID de la extensión de la Chrome Web Store.
4. Empaquetar: `GATEWAY_URL=https://… OAUTH_CLIENT_ID=… npm run build` → `segurnube-holded-sync-v<versión>.zip`.
5. Subir el ZIP a la Chrome Web Store.

## Desarrollo local

`DEV_AUTH_EMAIL=tu@correo.com HOLDED_API_KEY=… npm run dev` (la identidad de desarrollo se ignora con `NODE_ENV=production`).

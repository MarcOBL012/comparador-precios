# Comparador de Precios

App de Android que escanea la foto de un producto, lo identifica con IA y compara su precio en distintas tiendas peruanas (Plaza Vea, Wong), además de guardar un historial local de escaneos. Requiere iniciar sesión (Clerk) antes de poder escanear.

## Arquitectura

```
android/            App Android (Kotlin + Jetpack Compose)
  ├─ escaneo con CameraX → foto en base64
  ├─ onboarding (primera vez) → login/registro con Clerk → pantalla de escaneo
  ├─ historial local de escaneos (Room)
  └─ llama al backend (Retrofit) con el token de sesión de Clerk

api/, lib/           Backend (funciones serverless de Vercel, TypeScript)
  ├─ POST /api/scan  → requiere sesión válida (Clerk) → identifica el producto (IA,
  │                    Google Gemini) → busca el precio en paralelo en Plaza Vea y
  │                    Wong (scraping de sus APIs públicas de catálogo) → responde
  │                    con la identificación y los precios comparados
  └─ GET  /api/health
```

## Estructura del repositorio

| Carpeta | Contenido |
|---|---|
| `android/` | Proyecto Android completo (Gradle) |
| `api/` | Endpoints serverless (`scan.ts`, `health.ts`) |
| `lib/` | Lógica del backend: identificación con IA, scrapers, matching de productos, autenticación |
| `test/` | Tests del backend (Vitest) |
| `scripts/` | Scripts auxiliares (verificación manual de los scrapers) |

## Requisitos previos

- **Backend:** Node.js 20+ y npm.
- **Android:** Android Studio (o el SDK de Android + JDK 17 vía línea de comandos), `compileSdk 36` / `minSdk 26`.
- Una cuenta de **Vercel** (para desplegar el backend) y una integración de **Clerk** (autenticación) — ambas tienen plan gratuito.
- Una **API key de Google AI Studio** (Gemini) para la identificación de productos.

## 1. Backend

```bash
npm install
cp .env.example .env.local   # completar con tus claves (ver abajo)
npm test                     # corre la suite de tests (Vitest)
npm run build                # type-check (tsc --noEmit)
```

### Variables de entorno

Copia `.env.example` a `.env.local` y completa:

| Variable | De dónde se obtiene |
|---|---|
| `GOOGLE_GENERATIVE_AI_API_KEY` | [Google AI Studio](https://aistudio.google.com/apikey) |
| `CLERK_SECRET_KEY` | Dashboard de Clerk → API Keys → Secret key |

### Ejecutar/desplegar el backend

El backend son funciones serverless de Vercel (no un servidor tradicional). Para probarlo end-to-end necesitas desplegarlo:

```bash
npm install -g vercel
vercel link                          # vincula el repo a un proyecto de Vercel
vercel integration add clerk         # provisiona Clerk y descarga CLERK_SECRET_KEY automáticamente
vercel env pull .env.local           # trae las variables reales del proyecto
vercel deploy --prod                 # despliega
```

La URL resultante (`https://tu-proyecto.vercel.app`) es la que usará la app de Android (`scanBaseUrl`, ver abajo).

## 2. App Android

```bash
cp android/local.properties.example android/local.properties
```

Edita `android/local.properties`:

```properties
scanBaseUrl=https://tu-backend.vercel.app/
clerkPublishableKey=pk_test_tu_clave_publicable   # Dashboard de Clerk → API Keys → Publishable key
```

Luego, desde `android/`:

```bash
./gradlew assembleDebug          # compila el APK debug
./gradlew testDebugUnitTest      # corre los tests unitarios
```

O ábrelo directamente en Android Studio (`android/` como raíz del proyecto) y ejecuta la app en un emulador o dispositivo físico con el botón Run.

## 3. API REST de seguimiento de precios (Taller 3)

API propia, versionada en `/api/v1`, con base de datos Postgres (Supabase en producción, Docker en local). El usuario sigue un producto, el sistema revisa sus precios en las tiendas y genera alertas cuando baja.

### Arquitectura

```
Android (Retrofit)  →  api/v1/dispatch.ts  →  Router  →  Controller  →  Service  →  Repository  →  Postgres
                                                  │            │            │             │
                                                  │            │            │             └─ solo SQL (lib/*/repository.ts)
                                                  │            │            └─ reglas de negocio (lib/*/service.ts, lib/prices/alertRules.ts)
                                                  │            └─ validación con Zod + códigos HTTP (lib/*/controller.ts)
                                                  └─ autenticación: Clerk (usuario) o CRON_SECRET (tareas internas)
```

| Carpeta | Contenido |
|---|---|
| `api/v1/` | Punto de entrada serverless (un solo catch-all) |
| `lib/http/` | Router, respuestas y mapeo de errores de dominio a códigos HTTP |
| `lib/watches/` | Seguimientos: CRUD |
| `lib/prices/` | Revisión de precios, historial, alertas y reglas |
| `lib/db/` | Conexión a Postgres |
| `db/migrations/` | Esquema SQL normalizado (001–005) |
| `docs/api/` | `openapi.yaml` y colección de Postman |
| `test/watches`, `test/prices`, `test/integration` | Tests unitarios, de API y de integración contra Postgres real |

### Endpoints

| Método | Ruta | Descripción |
|---|---|---|
| POST | `/watches` | Seguir un producto (con precio objetivo opcional) |
| GET | `/watches` | Listar seguimientos (filtro `estado`, paginación) |
| GET | `/watches/{id}` | Detalle |
| PATCH | `/watches/{id}` | Cambiar objetivo o estado (pausar/reactivar) |
| DELETE | `/watches/{id}` | Dejar de seguir (borra sus alertas) |
| POST | `/watches/{id}/check` | Revisar precios ahora (operación de negocio) |
| GET | `/watches/{id}/history` | Historial de precios y estadísticas |
| GET | `/alerts` | Alertas del usuario |
| PATCH | `/alerts/{id}` | Marcar alerta como leída o no leída |
| GET/POST | `/internal/check-due` | Revisión automática (cron diario, requiere `CRON_SECRET`) |

Códigos: 200, 201, 204, 400 (validación), 401, 404, 405, 409 (ya seguido, límite de seguimientos, estado inválido), 422 (regla de negocio), 429 (con `Retry-After`), 502 (tiendas caídas), 503, 500. Detalle de cada ruta, cuerpos JSON y ejemplos en [`docs/api/openapi.yaml`](docs/api/openapi.yaml).

### Reglas de negocio

1. Un seguimiento por usuario y producto (409 `ya_seguido`).
2. Máximo 20 seguimientos activos por usuario (409 `limite_seguimientos`).
3. Una revisión cada 15 minutos por seguimiento (429).
4. Si el mejor precio es menor o igual al objetivo: alerta `objetivo_alcanzado` y el seguimiento pasa a `alcanzada`.
5. Alerta `minimo_historico` si supera el mínimo de al menos 3 observaciones previas.
6. Se descartan precios atípicos (menos del 40 % de la mediana).
7. Transiciones de estado válidas: `activa ↔ pausada`; `alcanzada → activa | pausada` (reactivar exige un objetivo menor).

### Base de datos

Esquema normalizado (3FN): `categories`, `brands`, `product_types`, `products`, `stores`, `store_listings`, `price_observations`, `app_users`, `devices`, `watches`, `watch_statuses` y `watch_status_transitions`, `alerts`, `alert_types`, `push_deliveries`, `identification_signatures`, `signature_confirmations` y la tabla de eventos `domain_events` (outbox). Las claves foráneas, los `unique` y los triggers garantizan la integridad aunque se escriba por fuera de la API.

### Correr todo en local

Requiere Docker.

```bash
npm install
npm run db:up                                                                    # Postgres en localhost:54329
DATABASE_URL=postgresql://postgres:postgres@localhost:54329/comparador npm run db:migrate
TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:54329/comparador npm test   # unitarios + integración
```

Para levantar la API en local (`http://localhost:3000/api/v1`, sin cuenta de Vercel) usa `npm run dev:api`, que arranca un servidor mínimo (`scripts/dev-server.ts`) con el mismo router que usa Vercel. Lee las variables del entorno de la terminal (no de `.env.local`).

PowerShell:

```powershell
$env:DATABASE_URL="postgresql://postgres:postgres@localhost:54329/comparador"; $env:AUTH_DEV_MODE="1"; $env:CRON_SECRET="cambia-esto"; npm run dev:api
```

Bash:

```bash
DATABASE_URL=postgresql://postgres:postgres@localhost:54329/comparador AUTH_DEV_MODE=1 CRON_SECRET=cambia-esto npm run dev:api
```

- `AUTH_DEV_MODE=1` permite el encabezado `X-Dev-User` en lugar de un token de Clerk, y se ignora cuando corre en Vercel.
- `CRON_SECRET=cambia-esto` es el valor que ya trae la colección de Postman (`cronSecret`).
- Si prefieres emular Vercel completo, `vercel dev` también funciona, pero requiere una cuenta y `vercel link`.

### Probar con Postman

Importa `docs/api/postman_collection.json` y ejecuta la colección completa con el Runner (cubre éxitos y fallos de los 10 endpoints). Variables: `baseUrl` (`http://localhost:3000/api/v1` o la URL de Vercel), `devUser` y `cronSecret`.

### En producción (Vercel + Supabase)

Variables de entorno en Vercel (Production y Preview): `DATABASE_URL` (cadena del *Transaction pooler* de Supabase) y `CRON_SECRET`, además de las del backend original. `vercel.json` programa la revisión diaria de seguimientos (`/api/v1/internal/check-due`).

## 4. Código de barras y límite diario de IA

La IA (Gemini) es el gasto variable de la app: cada foto y cada consejo del producto cuestan. En vez de pedirle a cada persona su propia clave, se controla de dos formas:

**Código de barras (sin IA, sin límite).** `POST /api/barcode` recibe el número leído por la cámara (ML Kit, en el celular, sin internet) y lo busca **exacto** en las tiendas VTEX (`fq=alternateIds_Ean`): la tienda devuelve el producto y su precio, sin IA y sin coincidencias falsas. Si ninguna lo tiene, prueba Open Food Facts (cobertura baja de productos peruanos) y busca por nombre; si tampoco, responde `404 codigo_no_encontrado` y la app sugiere la foto. Funciona en Perú: los productos peruanos llevan EAN-13 con prefijo 775 (GS1 Perú).

```http
POST /api/barcode   { "codigo": "7751271034098" }
200 { identification, tiendas, busquedaWeb, origen: "tienda" | "openfoodfacts", codigo }
```

**Límite diario por plan.** `/api/scan` (foto) y `/api/insights` (consejos) descuentan de un cupo diario (el día se cuenta en hora de Lima). Al agotarse responden `429` con `codigo: "cuota_agotada"`, el estado del cupo y `Retry-After`. Si la IA falla, el uso se devuelve. `GET /api/v1/usage` informa plan, uso y reinicio.

| Plan | Escaneos con IA / día | Consejos / día | Código de barras |
|---|---|---|---|
| Gratis | 10 | 20 | ilimitado |
| Premium | 100 | 500 | ilimitado |

Los valores se ajustan con `QUOTA_<PLAN>_<METRICA>` (ver `.env.example`). El **cobro del Premium no existe** (es un trabajo de clase): en la app es solo una pantalla informativa, y el plan de una persona lo cambia el equipo con `update app_users set plan = 'premium' where clerk_id = '...'`. Requiere la migración 007; sin ella la cuota falla «abierta» (deja usar la IA) y no se cae nada.

## 5. Búsqueda de tiendas: cómo decide y por qué no encuentra algo

El flujo es `identificar → decidir tiendas → buscar → emparejar → explicar`.

- **Identificación (Gemini).** Además de marca, nombre, presentación, categoría y tipo, devuelve el **modelo** y una **ficha de especificaciones** según la categoría (`SPEC_GUIDE` en `lib/identifyProduct.ts`: RAM y pantalla para tecnología, talla y suela para moda, sabor y contenido para abarrotes...). Un producto sin empaque (zapatilla, laptop) se identifica por logotipo y forma con confianza media, no con cero.
- **Umbral de confianza: 0.5.** Por debajo no se consulta ninguna tienda y la respuesta trae `lowConfidence: true` más una explicación; la app lee ese campo en vez de repetir el número.
- **Tiendas por categoría** (`ROUTES` en `lib/searchStores.ts`): supermercados (Plaza Vea, Wong, Metro) para alimentos y limpieza; Plaza Vea, Oechsle, Promart y **Shopstar** para tecnología y electrohogar; Oechsle, Shopstar y Plaza Vea para **moda** (calzado y ropa de Nike, Adidas, Puma...). Google Shopping (Serper) se suma salvo en abarrotes.
- **Tiendas oficiales de marca.** Nike Perú y Adidas Perú no exponen un catálogo consultable (Adidas bloquea consultas automáticas; Nike usa otra plataforma). Si la marca es Nike o Adidas se busca su página con Google (`site:`) y se muestra el **enlace, sin precio confirmado** (`lib/stores/officialStores.ts`).
- **Reintentos por tienda.** Si la frase completa (`marca + nombre`) no devuelve nada, se prueba `marca + modelo` y `marca + tipo` antes de rendirse (`searchTerms` en `lib/stores/vtexSearch.ts`).
- **Por qué no apareció.** Cada tienda sin resultado trae un `motivo` (`La tienda no tiene resultados`, `Hay 3 productos de esa marca, pero de otro modelo`, `...sin stock online`) y la respuesta trae una sola `sinResultados` que une todo y sugiere qué probar.
- **Circuit breaker** (`lib/resilience/circuitBreaker.ts`): una tienda o Serper que falla 3 veces seguidas se salta 30 s en vez de hacer esperar a cada escaneo hasta su timeout.

Para probar una tienda nueva sin IA: `npx tsx scripts/verify-stores.ts`. Una tienda VTEX se agrega con un archivo en `lib/stores/` y una entrada en `DIRECT_STORES` y `ROUTES`.

## 6. Arquitectura orientada a eventos y notificaciones push

El detalle y la justificación están en `docs/arquitectura-eventos/Plan_Arquitectura_Eventos.pdf`. Lo implementado:

- **Bandeja transaccional (outbox)** en Postgres: el evento se guarda en la misma transacción que el cambio. Una entrega por consumidor (`event_deliveries`) con reintentos de espera creciente (30 s a 16 min, 6 intentos), cola de fallos, arrendamientos y orden por agregado.
- **8 eventos** (`watch.*` y `alert.created`) y **4 consumidores**: `metrics`, `alert_evaluator` (alerta a **todos** los seguidores del producto), `watch_checker` (revisión programada) y `notification_dispatcher` (push).
- **Operación** (todos con `CRON_SECRET`): `GET /internal/events/dispatch`, `GET /internal/events/stats`, `GET /internal/events/dead` (cola de fallos), `POST /internal/events/retry` (reponer muertos), `POST /internal/events/purge` (depurar eventos entregados de más de 30 días).
- **Prueba de carga:** `npm run load:events -- 1000` publica 1.000 eventos contra Postgres local y mide cuánto tarda en entregarlos (medido: ~8 s; el objetivo era 5 min).
- **Notificaciones push (FCM):** `POST /api/v1/devices` registra el token del celular; cuando se crea una alerta, `notification_dispatcher` avisa a todos los celulares activos de quien sigue el producto, sin repetir y reintentando solo a los que fallaron. Sin `FCM_SERVICE_ACCOUNT` el consumidor no se registra y todo sigue funcionando.

### Activar Firebase paso a paso

1. En [console.firebase.google.com](https://console.firebase.google.com) crea un proyecto → agrega una app **Android** con el paquete `pe.com.comparadorprecios` → descarga `google-services.json` y cópialo a `android/app/` (está en `.gitignore`; sin ese archivo la app compila igual, sin push).
2. Firebase → Configuración del proyecto → **Cuentas de servicio** → *Generar nueva clave privada* → pega todo el JSON en la variable `FCM_SERVICE_ACCOUNT` de Vercel (Production). Requiere `EVENTS_DISPATCH=on` y `EVENTS_ALERTS=on` y un redeploy.
3. Instala el APK nuevo: la app pide el permiso de notificaciones una vez, registra el celular y, cuando un precio baje de tu objetivo, llega el aviso.

## Dependencias principales

**Backend:** TypeScript, Vercel Functions, [Vercel AI SDK](https://sdk.vercel.ai/) (`ai`, `@ai-sdk/google`) para la identificación con Gemini, `@clerk/backend` para verificar la sesión, Zod, Vitest para tests.

**Android:** Kotlin + Jetpack Compose, CameraX (captura de fotos), Retrofit + OkHttp (red), kotlinx.serialization, Room (historial local), Navigation Compose, DataStore (preferencia de onboarding), Clerk Android SDK (autenticación).

## Notas de seguridad

Ningún secreto (API keys, tokens) está commiteado en este repositorio — `.env.local`, `android/local.properties` y `.vercel/` están en `.gitignore`. Los archivos `.env.example` y `android/local.properties.example` documentan qué variables se necesitan, sin valores reales.

## Documentación adicional

`android/README.md` documenta el contrato exacto con el backend, la configuración local y el historial de escaneos.

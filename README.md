# E&D Global · Operaciones

Aplicación web instalable (PWA) para **solicitudes, órdenes de trabajo del taller, envíos con firma de recibido, cuentas por cobrar/pagar e informes con descarga a Excel**. Funciona en Android, iPhone y computador. Trabaja junto a Simple Invoice Manager: la facturación y el inventario siguen allá, y cada solicitud se enlaza con su número de factura.

- **Datos y login:** Firebase (Firestore + inicio de sesión con Google)
- **Publicación:** Firebase Hosting, automática desde GitHub
- **Costo:** gratis para un equipo pequeño (plan Spark). Las copias de seguridad automáticas requieren el plan Blaze (pago por uso, normalmente centavos al mes).

---

## Módulos y roles

| Módulo | Administrador | Ventas / oficina | Taller | Despachos |
|---|---|---|---|---|
| Resumen | ✅ | ✅ | ✅ | ✅ |
| Solicitudes | Crear y editar | Crear y editar | Ver y actualizar estado | Ver y actualizar estado |
| Taller (OT) | ✅ | ✅ | Crear y editar | Ver |
| Envíos | ✅ | ✅ | Ver | Crear, firmar, enlace de firma |
| Cuentas por cobrar / pagar | ✅ | ❌ (no la ve) | ❌ | ❌ |
| Informes y descarga a Excel | ✅ (incluye cartera) | ✅ (sin cartera) | ❌ | ❌ |
| Ajustes: usuarios, exportar, importar | ✅ | ❌ | ❌ | ❌ |

Los permisos se aplican en el servidor (`firestore.rules`), no solo en la pantalla.

**Enlace de firma para clientes:** en cada envío, el botón *Enlace para el cliente* genera una dirección única (`/firma.html?t=…`). El cliente la abre sin cuenta, ve **solo esa entrega**, firma una vez y la firma aparece sola en la app.

---

## Puesta en marcha (una sola vez, ~1 tarde)

### 1. Cuenta de Google de la empresa
Crea (o usa) un correo de Google de E&D Global. Con él vas a crear Firebase y GitHub, así la app no depende de la cuenta personal de nadie.

### 2. Firebase
1. Entra a <https://console.firebase.google.com> → **Agregar proyecto** → nombre, por ejemplo `ed-global-ops` (puedes desactivar Analytics).
2. **Authentication** → *Comenzar* → *Método de acceso* → habilita **Google**.
3. **Firestore Database** → *Crear base de datos* → modo **producción** → región `southamerica-east1 (São Paulo)`, la más cercana a Colombia.
4. **Configuración del proyecto** (ícono ⚙️) → *Tus apps* → ícono **</>** (app web) → nombre "Operaciones" → copia los valores de `firebaseConfig` y pégalos en `public/firebase-config.js`.
   - En `authDomain` pon `TU-PROYECTO.web.app` (o tu dominio propio si luego lo conectas).
5. En `.firebaserc` cambia `TU-PROYECTO` por el ID de tu proyecto.

### 3. Primer administrador (tú)
En **Firestore Database** → *Iniciar colección*:
- ID de la colección: `usuarios`
- ID del documento: **tu correo de Google en minúsculas** (ej. `gerencia@gmail.com`)
- Campos: `rol` (string) = `admin` · `activo` (boolean) = `true` · `nombre` (string) = tu nombre

Los demás usuarios los autorizas después desde la app: **⚙️ Ajustes → Autorizar usuario**.

### 4. GitHub
1. Crea un repositorio **privado** llamado `ed-global-app`.
2. Sube todo el contenido de esta carpeta, **incluida la carpeta oculta `.github`** (en Mac: `Cmd + Shift + .` para ver archivos ocultos). Lo más fácil es usar **GitHub Desktop**; también sirve *Add file → Upload files* en la web.
3. **Llave para publicar:**
   - Firebase → ⚙️ → *Cuentas de servicio* → **Generar nueva clave privada** (descarga un `.json`).
   - GitHub → tu repo → *Settings → Secrets and variables → Actions*:
     - Pestaña **Secrets** → *New repository secret* → nombre `FIREBASE_SERVICE_ACCOUNT` → pega todo el contenido del `.json`.
     - Pestaña **Variables** → *New repository variable* → nombre `FIREBASE_PROJECT_ID` → el ID de tu proyecto.
   - **Borra el `.json` de tu computador.** Nunca lo subas al repositorio.
   - Si el paso "Actualizar reglas de seguridad" falla por permisos: en <https://console.cloud.google.com/iam-admin/iam> busca esa cuenta de servicio y agrégale el rol **Administrador de reglas de Firebase** y **Administrador de Firebase Hosting**.
4. **Proteger la rama principal:** *Settings → Branches → Add branch ruleset* para `main`: bloquea borrado y "force push". Si trabajan varias personas, exige Pull Request antes de unir cambios.
5. **Seguridad del repositorio:** *Settings → Code security* → activa **Dependabot alerts** y **Secret scanning**. Activa la verificación en dos pasos en tu cuenta de GitHub.

### 5. Primera publicación
Al subir los archivos a `main`, GitHub publica la app sola (pestaña **Actions** para ver el avance). Queda en `https://TU-PROYECTO.web.app`.

Para marcar la versión: *Releases → Draft a new release → Choose a tag: `v1.0.0` → Publish*.

### 6. Instalar en los celulares
- **Android (Chrome):** abre la dirección → menú ⋮ → **Instalar app**.
- **iPhone (Safari):** abre la dirección → botón **Compartir** → **Agregar a inicio**.
- **Computador (Chrome/Edge):** ícono de instalar en la barra de direcciones.

### 7. Traer los datos de la versión anterior
En la versión que usabas dentro de Claude: **Resumen → Exportar datos (JSON)**. Luego, en la app nueva: **⚙️ Ajustes → Importar JSON**.

### 8. Copias de seguridad de los datos (muy recomendado)
GitHub guarda el **código**, no los **datos**. Para respaldar los datos:
1. Firebase → *Uso y facturación* → cambia al plan **Blaze** y pon una alerta de presupuesto (ej. USD 5).
2. Firestore → **Recuperación ante desastres** → activa **copias de seguridad programadas diarias** (retención 7–14 días).
3. Además, una vez por semana descarga **⚙️ Ajustes → Exportar copia (JSON)**.

### 9. Dominio propio (opcional)
Firebase → **Hosting → Agregar dominio personalizado** (ej. `app.edglobal.com.co`) y sigue las instrucciones de DNS. Después:
- Cambia `authDomain` en `public/firebase-config.js` por ese dominio.
- Agrégalo en **Authentication → Configuración → Dominios autorizados**.

---

## Cómo hacer cambios y versiones

- `main` = lo que usa el equipo. Cada cambio que entra a `main` se publica en minutos.
- Para cambios grandes: crea una rama, abre un **Pull Request** y GitHub genera una **vista previa** temporal para probar antes de aprobar.
- Numeración `vMAYOR.MENOR.PARCHE`:
  - `v1.0.1` corrección pequeña · `v1.1.0` función nueva · `v2.0.0` cambio grande.
- Al publicar una versión nueva, actualiza `VERSION` en `public/app.js`, `CACHE` en `public/sw.js` y anota el cambio en `CHANGELOG.md`.
- **Volver atrás:** Firebase → Hosting → *Historial de lanzamientos* → **Revertir** a la versión anterior (un clic).

## Estructura

```
public/                 La aplicación (lo que se publica)
  index.html            Página principal
  app.js                Toda la lógica (módulos, login, roles)
  styles.css            Estilos
  firma.html            Página pública de firma para clientes
  firebase-config.js    Datos de tu proyecto Firebase
  manifest.webmanifest  Hace la app instalable
  sw.js                 Permite abrirla sin internet
  icons/                Íconos
firestore.rules         Reglas de seguridad (quién puede ver y cambiar qué)
firebase.json           Configuración de publicación
.github/workflows/      Publicación automática y creación de versiones
docs/                   Política de privacidad (plantilla)
```

## Notas técnicas
- El Excel se genera en el navegador con SheetJS 0.18.5 (cdnjs), que se carga solo al pulsar el botón; requiere internet en ese momento.
- Sin compilación: HTML + JavaScript moderno con el SDK de Firebase 11.0.2 desde el CDN oficial (`gstatic.com`). Para actualizarlo, cambia la versión en los `import` de `app.js` y `firma.html`.
- Datos sin conexión: Firestore guarda una copia local y sincroniza al volver la señal.
- Los valores de `firebase-config.js` no son secretos; la protección está en `firestore.rules`.

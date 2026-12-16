# 🎉 PlayEvent

Eventos y juegos para la familia: amigo navideño o secreto, rifa y trivia en vivo. Página estática (GitHub Pages) + base de datos gratis (Supabase).

**Cómo funciona**
1. El organizador crea una cuenta, crea un grupo y comparte el enlace (o el código de 6 letras) por WhatsApp.
2. Cada familiar abre el enlace, crea su cuenta con su correo y contraseña, y queda dentro del grupo.
3. Cuando están todos (mínimo 6), el organizador pulsa **Hacer el sorteo**.
4. Cada quien entra con su correo y toca la tarjeta para descubrir a quién le tocó, y ve su lista de deseos.

El sorteo se hace **en la base de datos**, no en el navegador: nadie (ni el organizador) puede ver a quién le tocó a los demás. Forma un círculo aleatorio, así que nadie se regala a sí mismo.

---

## 1. Supabase (gratis)

1. Crea una cuenta en <https://supabase.com> y un **New project** (plan Free).
2. Ve a **SQL Editor → New query**, pega todo `supabase/schema.sql` y pulsa **Run**. Luego haz lo mismo, en orden, con `supabase/02_perfil_fotos.sql` (fotos de perfil), `supabase/03_eliminados.sql` (quitar participantes y nuevo código) , `supabase/04_editar_evento.sql` (tipo de juego, cupo, detalles y editar evento) , `supabase/05_juegos.sql` (Rifa y Trivia) y `supabase/06_juegos_evento.sql` (juegos por evento: Bingo, votaciones, ruleta y concursos).
3. Ve a **Authentication → Sign In / Providers → Email** y **desactiva "Confirm email"**.
   (El correo gratuito de Supabase tiene límites muy bajos; sin confirmación tu familia entra al instante.)
4. Ve a **Project Settings → API** (o **API Keys**) y copia:
   - **Project URL**
   - **anon / publishable key** (¡nunca la `service_role` / `secret`!)

## 2. Configurar

Edita `config.js`:

```js
export const SUPABASE_URL = 'https://xxxxxxxx.supabase.co';
export const SUPABASE_ANON_KEY = 'eyJ...';   // o sb_publishable_...
```

Es seguro que esta clave sea pública: las reglas de seguridad (RLS) del `schema.sql` son las que protegen los datos.

## 3. Publicar en GitHub Pages

1. Crea un repositorio en GitHub (p. ej. `play-event`) y sube estos archivos a la rama `main`.
2. En el repo: **Settings → Pages → Source: Deploy from a branch → `main` / `(root)` → Save**.
3. En un minuto estará en `https://TU-USUARIO.github.io/play-event/`.
4. (Opcional) En Supabase, **Authentication → URL Configuration → Site URL**, pon esa dirección.

## Probar en tu computador

Los módulos JS no funcionan abriendo el archivo con doble clic; usa un servidor local:

```bash
npx serve .
# o
python -m http.server 8000
```

## Notas

- **¿Alguien se unió tarde?** El organizador pulsa **Deshacer sorteo**, la persona se une y se sortea de nuevo.
- **Olvidó su contraseña:** sin correo configurado, lo más simple es que el organizador la cambie en Supabase → Authentication → Users.
- El plan gratuito de Supabase pausa proyectos tras ~1 semana sin uso; se reactiva desde el panel.

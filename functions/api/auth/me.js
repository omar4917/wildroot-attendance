import { getPublicSettings, json } from '../../_lib/db.js';
import { getLocalNowParts } from '../../_lib/time.js';

export async function onRequestGet(context) {
  const { auth, settings } = context.data;
  const publicSettings = getPublicSettings(settings);
  const now = getLocalNowParts(publicSettings.timezone);

  return json({
    ok: true,
    authenticated: Boolean(auth),
    auth: auth || null,
    settings: publicSettings,
    server_now: now,
  });
}

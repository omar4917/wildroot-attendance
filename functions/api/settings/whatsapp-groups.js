import { errorJson, json, readJsonBody, requireAdmin } from '../../_lib/db.js';
import { fetchWhatsAppGroups, getWhatsAppConfig } from '../../_lib/notify.js';

export async function onRequestPost(context) {
  const denied = requireAdmin(context);
  if (denied) return denied;

  const body = (await readJsonBody(context.request)) || {};
  const saved = getWhatsAppConfig(context.data.settings);
  const config = {
    ...saved,
    ...(body.whatsapp || {}),
  };

  try {
    const groups = await fetchWhatsAppGroups(config);
    return json({ ok: true, groups });
  } catch (err) {
    return errorJson(err?.message || 'Failed to load WhatsApp groups', 400);
  }
}

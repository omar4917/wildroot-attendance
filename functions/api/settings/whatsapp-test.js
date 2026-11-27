import { errorJson, json, readJsonBody, requireAdmin } from '../../_lib/db.js';
import { getWhatsAppConfig, sendWhatsAppMessage } from '../../_lib/notify.js';

export async function onRequestPost(context) {
  const denied = requireAdmin(context);
  if (denied) return denied;

  const body = (await readJsonBody(context.request)) || {};
  const saved = getWhatsAppConfig(context.data.settings);
  const config = {
    ...saved,
    ...(body.whatsapp || {}),
    enabled: true,
  };

  const siteName = context.data.settings.site_name || 'WildRoot Attendance';
  const testText = `🔔 *Test Notification* — ${siteName}\nWhatsApp team group alerts for Clock In & Clock Out are connected!`;

  try {
    const result = await sendWhatsAppMessage(config, testText, { event: 'test' });
    return json({ ok: true, result });
  } catch (err) {
    return errorJson(err?.message || 'Failed to send WhatsApp test message', 400);
  }
}

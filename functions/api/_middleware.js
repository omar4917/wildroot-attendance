import { ensureBootstrapped, errorJson, getAuthSession } from '../_lib/db.js';

export async function onRequest(context) {
  try {
    const settings = await ensureBootstrapped(context.env);
    const auth = await getAuthSession(context.request, context.env, settings);
    context.data.settings = settings;
    context.data.auth = auth;
    return await context.next();
  } catch (err) {
    const status = err?.status || 500;
    return errorJson(err?.message || 'Internal Server Error', status);
  }
}

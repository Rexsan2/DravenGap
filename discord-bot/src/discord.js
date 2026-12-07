// Discord REST helpers and request signature check.
const API = 'https://discord.com/api/v10';

export async function api(env, method, path, body) {
    for (let attempt = 0; attempt < 3; attempt++) {
        const form = body instanceof FormData;
        const res = await fetch(API + path, {
            method,
            headers: { Authorization: 'Bot ' + env.DISCORD_BOT_TOKEN, ...(form || !body ? {} : { 'Content-Type': 'application/json' }) },
            body: form ? body : body ? JSON.stringify(body) : undefined
        });
        if (res.status === 429) {   // rate limited: wait what Discord asks, then retry
            const j = await res.json().catch(() => ({}));
            await new Promise(r => setTimeout(r, Math.min(5000, (j.retry_after || 1) * 1000)));
            continue;
        }
        const text = await res.text();
        return { ok: res.ok, status: res.status, data: text ? JSON.parse(text) : null };
    }
    return { ok: false, status: 429, data: null };
}

export const b64ToBytes = (b64) => Uint8Array.from(atob(b64), c => c.charCodeAt(0));

// A message body: JSON, or multipart with PNGs (shown by the message as attachment://<filename>). `image`: one PNG as base64
// (named `filename`), or several as [[base64, filename], ...]. Without an image, `attachments: []` removes old ones, so a
// message never keeps a stale picture.
export function body(message, image, filename) {
    const files = Array.isArray(image) ? image.filter(f => f && f[0]) : image ? [[image, filename]] : [];
    if (!files.length) return { ...message, attachments: [] };
    const form = new FormData();
    form.append('payload_json', JSON.stringify({ ...message, attachments: files.map(([, name], id) => ({ id, filename: name })) }));
    files.forEach(([b64, name], i) => form.append(`files[${i}]`, new Blob([b64ToBytes(b64)], { type: 'image/png' }), name));
    return form;
}

// Edit the message kept in `slot`; post it again if it does not exist yet or was deleted. A message posted in the old layout
// (plain content / embeds) cannot always be edited into the component layout: Discord answers 400, so it is replaced.
export async function upsert(env, slot, message, image, filename = slot + '.png') {
    const key = 'msg:' + slot;
    const id = await env.STATE.get(key);
    if (id) {
        const r = await api(env, 'PATCH', `/channels/${env.CHANNEL_ID}/messages/${id}`, body(message, image, filename));
        if (r.ok) return id;
        if (r.status === 400) await api(env, 'DELETE', `/channels/${env.CHANNEL_ID}/messages/${id}`);
        else if (r.status !== 404) throw new Error(`edit ${slot}: ${r.status} ${JSON.stringify(r.data)}`);
    }
    const r = await api(env, 'POST', `/channels/${env.CHANNEL_ID}/messages`, body(message, image, filename));
    if (!r.ok) throw new Error(`post ${slot}: ${r.status} ${JSON.stringify(r.data)}`);
    await env.STATE.put(key, r.data.id);
    if (slot === 'board') await api(env, 'PUT', `/channels/${env.CHANNEL_ID}/pins/${r.data.id}`);
    return r.data.id;
}

const hexBytes = (h) => new Uint8Array(h.match(/../g).map(b => parseInt(b, 16)));

export async function verify(request, publicKey) {
    const sig = request.headers.get('X-Signature-Ed25519');
    const ts = request.headers.get('X-Signature-Timestamp');
    const text = await request.text();
    if (!sig || !ts || !publicKey) return null;
    try {
        const key = await crypto.subtle.importKey('raw', hexBytes(publicKey), { name: 'Ed25519' }, false, ['verify']);
        const ok = await crypto.subtle.verify('Ed25519', key, hexBytes(sig), new TextEncoder().encode(ts + text));
        return ok ? text : null;
    } catch { return null; }
}

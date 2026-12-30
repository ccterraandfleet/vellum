/* The only network call in the app. Kept tiny and always forgiving: a failed
   director call still returns something the stage can perform. */
const ENDPOINT = 'https://lyra-01a6009e.base44.app/functions/realmDirector';

export async function askDirector(world, action, mode) {
  const t0 = performance.now();
  try {
    const r = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ world, action, mode }),
    });
    const d = await r.json();
    if (d.error) throw new Error(d.error);
    d.clientMs = Math.round(performance.now() - t0);
    return d;
  } catch (e) {
    return {
      beats: [{ verb: 'cast', actor: 'pc', target: null, params: {}, t0: 0, dur: 1 }],
      camera: { focus: 'pc', shot: 'medium' },
      narration: 'The story stumbles for a moment and finds its feet again.',
      deltas: {}, check: null, ms: 0, clientMs: Math.round(performance.now() - t0),
      model: 'offline',
    };
  }
}

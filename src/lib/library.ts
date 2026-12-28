export const CONSENT = 'rewind:consent:v1';
type Records = Record<string, unknown>;
type Reply = { enabled?: boolean; error?: string; records?: Records; revision?: string; committed?: boolean };

export async function send(type: string, args: object = {}): Promise<Reply> {
  const reply = await chrome.runtime.sendMessage({ type, ...args }) as Reply | undefined;
  if (!reply || reply.error) throw new Error('Rewind request failed');
  return reply;
}

export async function getSnapshot() {
  const { records, revision } = await send('rewind:list');
  if (!records || !revision) throw new Error('Missing library snapshot');
  return { records, revision };
}

export async function getRecords(): Promise<Records> {
  return (await getSnapshot()).records;
}

export async function commitRestore(values: Records, revision: string) {
  const { committed } = await send('rewind:restore', { values, revision });
  if (typeof committed !== 'boolean') throw new Error('Invalid restore response');
  return committed;
}

export async function writeRecords(expected: Records, values: Records, remove: string[] = []) {
  const { committed } = await send('rewind:write', { expected, values, remove });
  if (typeof committed !== 'boolean') throw new Error('Invalid pin edit response');
  return committed;
}

// Probe with a read only. A late worker response must never apply a consent choice after a timeout.
export async function workerReady() {
  let timer: number | undefined;
  try {
    return await Promise.race([
      send('rewind:access').then(reply => typeof reply.enabled === 'boolean'),
      new Promise<boolean>(resolve => { timer = window.setTimeout(() => resolve(false), 3500); }),
    ]);
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

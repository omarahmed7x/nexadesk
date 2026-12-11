import { io } from 'socket.io-client';

// Runs against two locally running API instances and the developer database.
// Every input comes from the environment, so no account and no credential lives in the repo:
//   DEV_EMAIL, DEV_PEER_EMAIL, DEV_PASSWORD  the two developer-database accounts
//   PROOF_CONVERSATION_ID                    a conversation both accounts are in
const A = process.env.PROOF_A_URL ?? 'http://127.0.0.1:4000';
const B = process.env.PROOF_B_URL ?? 'http://127.0.0.1:4001';
const CONVERSATION = process.env.PROOF_CONVERSATION_ID;
const EMAIL = process.env.DEV_EMAIL;
const PEER_EMAIL = process.env.DEV_PEER_EMAIL;
const PASSWORD = process.env.DEV_PASSWORD;

if (!CONVERSATION || !EMAIL || !PEER_EMAIL || !PASSWORD) {
  console.error(
    'Set PROOF_CONVERSATION_ID, DEV_EMAIL, DEV_PEER_EMAIL and DEV_PASSWORD ' +
      '(accounts in the developer database) before running this proof.'
  );
  process.exit(1);
}
const marker = `cross-instance-${Date.now()}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function login(email) {
  const response = await fetch(`${A}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD })
  });
  if (!response.ok) throw new Error(`login ${email} -> ${response.status}`);
  const cookie = response.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  return { cookie, body: await response.json() };
}

const omar = await login(EMAIL);
const salma = await login(PEER_EMAIL);

// The socket lives on instance B; the message will be written through instance A.
const socket = io(`${B}/realtime`, {
  transports: ['websocket'],
  extraHeaders: { cookie: omar.cookie },
  auth: { token: omar.body.accessToken }
});

const received = [];
const presence = [];
socket.on('message:new', (payload) => received.push(payload));
socket.on('presence', (payload) => presence.push(payload));

await new Promise((resolve, reject) => {
  socket.on('realtime:ready', resolve);
  socket.on('realtime:error', reject);
  setTimeout(() => reject(new Error('socket never became ready')), 8000);
});

const joined = await socket.emitWithAck('conversation:join', { conversationId: CONVERSATION });
const ping = await socket.emitWithAck('presence:ping');

const posted = await fetch(`${A}/api/v1/conversations/${CONVERSATION}/messages`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie: salma.cookie },
  body: JSON.stringify({ body: `رسالة اختبار عبر نسختين ${marker}` })
});
if (!posted.ok) throw new Error(`post -> ${posted.status} ${await posted.text()}`);

for (let i = 0; i < 40 && !received.some((p) => p.message?.body?.includes(marker)); i += 1) await sleep(100);

const hit = received.find((p) => p.message?.body?.includes(marker));
console.log(JSON.stringify({
  socketInstance: B,
  writeInstance: A,
  joined: joined?.ok ?? joined,
  presencePingOnline: ping?.online ?? ping,
  presenceEventsSeen: presence.length,
  deliveredAcrossInstances: Boolean(hit),
  deliveredConversationId: hit?.conversationId ?? null,
  marker
}, null, 2));

socket.close();
process.exit(hit ? 0 : 1);

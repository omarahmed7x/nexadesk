import { io } from 'socket.io-client';

const A = 'http://127.0.0.1:4000';
const B = 'http://127.0.0.1:4001';
const CONVERSATION = '37bb2cff-cf11-44cf-963f-d487902b33e0';
const PASSWORD = 'NexaDesk-Dev-2026';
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

const omar = await login('omar@nexadesk.dev');
const salma = await login('salma@nexadesk.dev');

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

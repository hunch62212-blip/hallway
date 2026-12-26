export const QUESTION_MAX = 2500;
export const ASK_BYTES = 60_000;
export const HISTORY_BYTES = 600_000;

interface Turn { role: string; content: string; provider?: string; error?: boolean }

// Limit serialized UTF-8, including escaping, while preserving the newest turn.
function fit<T extends { messages: Turn[] }>(request: T, limit: number) {
  const encoder = new TextEncoder();
  let body = JSON.stringify(request);
  while (request.messages.length > 1 && encoder.encode(body).byteLength > limit) {
    request.messages.shift();
    body = JSON.stringify(request);
  }
  return body;
}
export function askBody(turns: Turn[], pin?: string) {
  const messages = turns.filter(m => !m.error).slice(-12).map(({role,content}) =>
    ({ role, content: content.slice(0, role === "user" ? QUESTION_MAX : 6000) }));
  return fit({ messages, pin: pin?.slice(0, 40) }, ASK_BYTES);
}
export function historyBody(chat: {id:string; title:string; messages:Turn[]}) {
  const messages = chat.messages.filter(m => !m.error).slice(-60).map(({role,content,provider}) =>
    ({role,content:content.slice(0,8000),provider:provider?.slice(0,40)}));
  return fit({id:chat.id,title:chat.title,messages}, HISTORY_BYTES);
}

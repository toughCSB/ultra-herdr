import {createHash, randomUUID} from 'node:crypto';

// One versioned document on the owning Core, shared by all screens viewing this space.
export async function syncTodos({space, on, coreId, version, change}, rpc) {
  if (!/^sp[a-z0-9_-]{1,80}$/i.test(space) || !coreId || !(on === null || typeof on === 'string' && on))
    throw Error('기기 또는 스페이스 정보가 없습니다.');
  const hello = await rpc.request('hello', {generation:1});
  const owner = on === null ? hello.core : (await rpc.request('machine.list', {})).machines
    .find(m => m.name === on && !m.temporary && m.state === 'connected');
  if (owner?.id !== coreId) throw Error('기기 연결이 달라졌습니다. 다시 열어 주세요.');
  // Core names are limited to 32 lowercase characters. Keep the full space ID in the value too.
  const target = {name:'uh-todo-' + createHash('sha256').update(space).digest('hex').slice(0,24), ...(on ? {on} : {})};
  async function read() {
    const doc = await rpc.request('doc.get', target);
    const rows = doc.version === 0 && doc.value == null ? [] : doc.value?.space===space ? doc.value.items : null;
    if (!Number.isSafeInteger(doc.version) || !Array.isArray(rows) ||
        !rows.every(x => typeof x?.text === 'string' && typeof x.id === 'string' && typeof x.done === 'boolean'))
      throw Error('할 일 형식을 확인해 주세요. 기존 목록은 보존됩니다.');
    return {version:doc.version, items:rows};
  }
  const doc = await read();
  if (!change) return doc;
  if (version !== doc.version) return {...doc, conflict:true};
  const {op, id} = change, text = change.text?.trim();
  if (['add','edit'].includes(op) && (!text || text.length > 500)) throw Error('1~500자로 입력하세요.');
  const item = doc.items.find(x => x.id === id);
  if (op === 'add') doc.items.unshift({id:randomUUID(), text, done:false});
  else if (!item) throw Error('할 일을 다시 불러오세요.');
  else if (op === 'edit') item.text = text;
  else if (op === 'toggle') item.done = !item.done;
  else if (op === 'remove') doc.items = doc.items.filter(x => x.id !== id);
  else throw Error('지원하지 않는 작업입니다.');
  try {
    await rpc.request('doc.set', {...target, version, value:{space,items:doc.items}});
  } catch (e) {
    if (e.kind === 'conflict') return {...await read(), conflict:true};
    throw e;
  }
  return read();
}

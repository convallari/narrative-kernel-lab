// Deliberately self-contained. The exact function is embedded in the editable
// architecture and in the portable designer. No eval or generated expressions
// are needed for user keywords.
export function recall(ctx, policy) {
  const actor = ctx.state.actors.find(a => a.actorId === ctx.actorId);
  const written = new Set(actor?.memoryEventIds || []);
  const query = (ctx.playerInput || "").toLowerCase();
  const keys = query.match(/[a-z0-9]+|[\u3400-\u9fff]+/g) || [];
  const pairs = new Set();
  for (const word of keys) {
    for (let i = 0; i < word.length-1; i++) pairs.add(word.slice(i, i+2));
  }
  const events = [...ctx.state.eventLog].sort((a,b) => a.revision - b.revision);
  const items = [];
  const pool = [];
  for (const ev of events) {
    const chat = ev.conversation;
    const owns = ev.primaryActorId === ctx.actorId;
    const visible = chat
      ? policy.audience === 'shared' || (policy.audience === 'speaker' ? owns :
        chat.presentActorIds.includes(ctx.actorId) && (owns || chat.scope === 'scene'))
      : ev.public || owns || ev.audienceIds.includes(ctx.actorId) ||
        ev.witnessIds.includes(ctx.actorId) || written.has(ev.eventId);
    const item = {id:ev.eventId, label:'[r'+ev.revision+'] '+ev.summary, included:false, reason:''};
    items.push(item);
    if (!visible) {
      item.reason = chat && policy.audience === 'speaker' ? '只保留答话人的记录' :
        chat && !chat.presentActorIds.includes(ctx.actorId) ? '说话时不在场' :
        chat ? '私聊未指定该角色' : '没有亲历或获知记录';
      continue;
    }
    pool.push({ev,item});
  }
  const ranked = [];
  for (const [i,{ev,item}] of pool.entries()) {
    const text = ((ev.conversation?.input || '')+' '+ev.summary).toLowerCase();
    const match = policy.pins.find(term => text.includes(term.toLowerCase()));
    const hit = policy.recall && [...pairs].find(pair => text.includes(pair));
    const recent = i >= pool.length - policy.window;
    if (!recent && !hit && !match) {
      item.reason = '超出最近 '+policy.window+' 条，未命中召回规则';
      continue;
    }
    const rank = match ? 3 : hit ? 2 : 1;
    item.reason = match ? '常驻词「'+match+'」' : hit ? '提问命中「'+hit+'」' : '最近 '+policy.window+' 条内';
    ranked.push({ev,item,rank});
  }
  ranked.sort((a,b) => b.rank-a.rank || b.ev.revision-a.ev.revision);
  for (const {item} of ranked.slice(policy.limit)) item.reason += '，超出输出上限';
  const data = ranked.slice(0,policy.limit).sort((a,b) => a.ev.revision-b.ev.revision).map(({ev,item}) => {
    item.included=true;
    return {revision:ev.revision, actor:ev.primaryActorId, kind:ev.kind, public:ev.public, summary:ev.summary,
      ...(ev.conversation ? {playerInput:ev.conversation.input} : {})};
  });
  return {data,items};
}

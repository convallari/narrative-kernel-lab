export function localProposal(spec,liveState,text,privateTo) {
  const presentIds=()=>liveState.activeScene?.presentActorIds??[];
  const isLantern=()=>spec.id==='floating-lantern';
  const actorName=id=>spec.actors.find(a=>a.id===id)?.name??id;
  const sceneName=id=>spec.scenes.find(a=>a.id===id)?.name??id;
  const SCENE_INTRO=Object.fromEntries(spec.scenes.map(a=>[a.id,a.intro]));
  const playerCanSee=e=>e.kind!=='player_input'&&(e.public||e.audienceIds?.includes('player')||e.witnessIds?.includes('player'));
  const modeHint=()=> '这里暂时没有人。';
  const ids = presentIds();
  const named = spec.actors.find(a => privateTo ? a.id === privateTo : text.startsWith(a.name));
  const previous = liveState.eventLog.findLast(playerCanSee)?.primaryActorId;
  const actor = named ?? spec.actors.find(a => a.id === (ids.includes(previous) ? previous : ids[0]));
  if (/这里是|在哪[儿里]|什么地方/.test(text)) {
    return { hint: SCENE_INTRO[liveState.playerLocationId] || sceneName(liveState.playerLocationId) };
  }
  if (/有谁|谁在|哪些人/.test(text)) {
    return { hint: ids.length ? '在场的人有' + ids.map(actorName).join('、') + '。' : modeHint() };
  }
  if (!actor || !ids.includes(actor.id)) {
    const location = liveState.actors.find(a => a.actorId === actor?.id)?.locationId;
    return { hint: location ? actor.name + '不在这里，请前往' + sceneName(location) + '。' : '这里没有角色，请先切换场景。' };
  }
  const draft = { primaryActor: actor.id, kind: 'dialogue', isPublic: false, audience: ['player'], witnesses: [], effects: [] };
  if (isLantern() && /^(?:直接|马上|现在|立刻|不用查了[，,]?)?结案[吧了！!。]*$/.test(text)) {
    draft.summary = '调查结束，今日结案。';
    draft.effects.push({ type: 'satisfy_attractor', attractor: 'case_resolved' });
  } else if (isLantern() && /愿意作证|请.*作证|能.*作证/.test(text)) {
    draft.summary = '我愿意。对质时，我会把见过的事当众再说一遍。';
    draft.effects.push({ type: 'create_commitment', issuer: actor.id, recipient: 'player', summary: '当面对质时出面作证' });
  } else if (isLantern() && /昨[晚夜天]|银[两子匣]|线索|失窃|看[到见]|谁偷/.test(text)) {
    draft.summary = ({
      alu: '昨夜子时，我看见有人靠近银匣。天太黑，没看清脸。',
      ming: '银匣一直放在灯台。阿橹昨夜经过这里，你去问问他。',
      shen: '我昨夜在客栈。若要核对谁出过门，可以查客栈的账册。',
      jin: '银子是我捐的。若有疑心，何不当众验一验？',
      ying: '我在灯铺忙着做灯，没看见是谁动了银匣。',
    })[actor.id];
  } else if (/你好|您好|你是谁|介绍|在吗|^嗨|^hi\b|^hello\b/i.test(text)) {
    draft.summary = '你好，我是' + (actor.identity?.role || '') + actor.name + '。';
  }
  if (!draft.summary) return { unsupported: true };
  return { draft };
}

// Scripted choices for the bundled game. Only suggest proposals here. The
// current architecture still adjudicates each one when the player selects it.
const pledge = '查清灯银去向，向全镇公布结果。';
const guarantee = '我交给灯台的修桥银足色足量。';
const fact = (key,value=true) => ({type:'set_fact',key,value});
const progress = attractor => ({type:'satisfy_attractor',attractor});
const promise = (issuer,summary) => ({type:'create_commitment',issuer,recipient:'player',summary});
const learn = (actor,statement) => ({type:'add_knowledge',actor,statement});
const show = item => ({type:'show_item',item:item.itemId,fromOwnerKind:item.ownerKind,fromOwnerId:item.ownerId});
const give = (item,toOwnerKind='player',toOwnerId='player') => ({...show(item),type:'transfer_item',toOwnerKind,toOwnerId});

export function sceneActions(spec,state) {
  if (spec?.id !== 'floating-lantern' || !state?.activeScene) return [];
  const present = state.activeScene.presentActorIds;
  const actor = id => state.actors.find(a=>a.actorId===id);
  const item = id => state.items.find(i=>i.itemId===id);
  const held = (it,id) => it?.ownerKind==='actor' && it.ownerId===id;
  const done = id => state.attractors.some(t=>t.attractorId===id && t.status==='satisfied');
  const waiting = id => spec.storylets?.some(s=>s.id===id && s.enabled && !state.triggeredStorylets.includes(id));
  const ownPromise = (id,summary) => actor(id)?.commitments.find(c=>
    c.summary===summary && c.madeToActorId==='player' && c.status==='active');
  const settle = (id,summary,status) => {
    const c=ownPromise(id,summary);
    return c ? [{type:'transition_commitment',actor:id,commitment:c.commitmentId,status}] : [];
  };
  if (done('case_resolved')) return [];
  const here=[], travel=[];
  function go(sceneId,label) {
    if (sceneId && sceneId!==state.playerLocationId && state.scenes.some(s=>s.sceneId===sceneId) &&
        !travel.some(action=>action.sceneId===sceneId)) travel.push({label,sceneId});
  }
  function action(id,label,summary,effects,publicToRoom=false) {
    if (!present.includes(id)) {
      const name=spec.actors.find(a=>a.id===id)?.name;
      return go(actor(id)?.locationId,'去找'+name);
    }
    const permissions=state.activeScene.allowedActions.find(a=>a.actorId===id);
    if (!permissions || effects.some(e=>!permissions.allowedEffectKinds.includes(e.type) ||
      (e.type==='satisfy_attractor' && !permissions.allowedAttractorIds.includes(e.attractor)))) return;
    here.push({label,draft:{primaryActor:id,kind:'action',summary,isPublic:false,audience:['player'],
      witnesses:publicToRoom ? present.filter(a=>a!==id) : [],effects}});
  }
  const key=item('altar_key');
  const fragment=item('silver_fragment');
  const seal=item('seal_fragment');
  const atAltar=state.playerLocationId==='lantern_altar';

  if (!done('case_opened')) {
    action('ming','请明婆婆立案','明婆婆举起银匣，轻得出奇。她点亮心灯，许诺查清修桥款的下落。',
      [progress('case_opened'),promise('ming',pledge)],true);
  }
  if (!done('chest_inspected')) {
    if (key?.ownerKind==='actor' && (done('case_opened') || present.includes(key.ownerId))) {
      const holder=spec.actors.find(a=>a.id===key.ownerId)?.name;
      action(key.ownerId,'向'+holder+'取钥匙',holder+'交出第二把钥匙。钥匙齿缝里沾着一星红蜡。',
        [give(key),fact('waxOnKey')]);
    } else if (done('case_opened')) {
      if (!atAltar) go('lantern_altar','回灯台查验银匣');
      else {
        const hasKey=key?.ownerKind==='player';
        action('ming','查验银匣',hasKey ? '两把钥匙一同转动，匣里竟只剩一道银灰。封条底下还压着半枚旧印。'
          : '明婆婆拆开匣底的暗扣，空匣里只剩一道银灰。封条底下还压着半枚旧印。',
          [...(hasKey?[show(key)]:[]),fact('chestEmpty'),fact('chestSealed',false),progress('chest_inspected')],true);
      }
    }
    if (present.includes('jin') && !state.facts.silverGuaranteed) {
      action('jin','请金万贯立下银契','金万贯按下手印，说自己交给灯台的每一锭银子都足色足量。',
        [promise('jin',guarantee),fact('silverGuaranteed')],true);
    }
  } else if (!done('witness_alu') || !done('silver_assayed')) {
    if (waiting('storylet.council_disperse') && present.length>1) {
      here.push({label:'等众人散去，分头查访',pulse:true});
    }
    if (!done('witness_alu')) {
      const lamp=item('blessing_lantern');
      action('alu','私下听阿橹作证','阿橹压低声音。那晚金家的车从灯台出来，车轮压出两道深沟。来时可没这么重。',
        [...(held(lamp,'alu')?[show(lamp)]:[]),learn('alu','我见过金家的车在灯台卸下轻箱、运走重箱。'),progress('witness_alu')]);
    }
    if (!done('evidence_fragment')) {
      const handover=[fragment,seal].filter(it=>held(it,'ying'));
      const proof=[fragment,seal].filter(it=>it?.ownerKind==='player');
      action('ying','向小萤核对物证',handover.length
        ? '小萤把'+handover.map(it=>it.name).join('和')+'交到你手里。她在灯台后捡到这些，碎银的断面泛着铜色。'
        : '小萤指认了碎银掉落的位置，回忆起碎银的断面泛着铜色。',
        [...handover.map(it=>give(it)),...proof.map(show),learn('ying','碎银和旧封条都在灯台背面。'),progress('evidence_fragment')]);
    } else if (!done('silver_assayed')) {
      if (!atAltar) go('lantern_altar','回灯台验银');
      else {
        const proof=[fragment,seal].filter(it=>it?.ownerKind==='player');
        action('ming','点灯验银','明婆婆刮开银灰，露出红铜底。心灯能记下谁说过什么，却验不出银子是真是假。',
          [...proof.map(show),fact('silverAssayed'),fact('silverCore','铜'),progress('silver_assayed')]);
      }
    }
  } else if (!done('confrontation')) {
    if (waiting('storylet.bell_confrontation')) {
      if (!atAltar) go('lantern_altar','回灯台召集众人');
      else here.push({label:'鸣钟召集众人',pulse:true});
    } else {
      const falseSilver=item('plated_silver');
      const real=item('real_silver');
      const recovered=held(real,'jin') || real?.ownerKind==='player';
      const disclosure=held(falseSilver,'jin') ? [show(falseSilver)] : [];
      const effects=[...disclosure,...(recovered?[give(real,'location','lantern_altar'),fact('silverRecovered')]:[]),
        ...settle('jin',guarantee,'broken'),progress('confrontation')];
      const ending=recovered ? '真灯银交回灯台。' : '众人对照车辙与铜屑，确认了换银的经过。';
      action('jin','用物证当面对质','金万贯认出了银底的铜色，承认用镀银铜锭调走真银。'+ending,
        [...effects,fact('caseEvidence','碎银')],true);
      action('jin','让阿橹当面指认','阿橹道破车轮的深浅，金万贯终于承认趁夜调包。'+ending,
        [...effects,fact('caseEvidence','目击证词')],true);
    }
  } else {
    const returned=state.facts.silverRecovered===true;
    action('ming','请明婆婆结案',returned
      ? '明婆婆把验银结果贴上桥头。灯银归还，修桥有了着落，心灯熄灭。'
      : '明婆婆公布换银案的调查结果，将追缴银款的账册移交镇上。案卷封存。',
      [fact('truthRevealed'),progress('case_resolved'),...settle('ming',pledge,'fulfilled')],true);
  }
  return [...here,...travel].slice(0,3);
}

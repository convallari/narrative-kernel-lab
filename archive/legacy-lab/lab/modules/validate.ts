// evidence 可消融；内核权限、修订及生命周期规则仍由内核执行。
export default function run(input: any, api: any) {
  const proposal = input.outputs.proposal;
  try {
    api.core.validateWorldProposal(input.state, proposal);
    if (input.config.evidence && proposal.effects.some((e: any) => e.kind === 'transition_commitment' && e.status === 'fulfilled')) {
      const evidence = proposal.event.kind === 'action' && proposal.effects.some((e: any) =>
        e.kind === 'set_fact' && e.key === input.scenario.targetFact && e.value === true);
      if (!evidence) throw new Error('EVIDENCE_MISSING: 履行需要交付动作及对应事实效果');
    }
    return { accepted: true, errors: [] };
  } catch (error: any) { return { accepted: false, errors: [error.message] }; }
}

export default function run(input: any, api: any) {
  if (!input.outputs.validate.accepted) return { state: input.state, committed: false };
  return api.core.applyWorldProposal(input.state, input.outputs.proposal);
}

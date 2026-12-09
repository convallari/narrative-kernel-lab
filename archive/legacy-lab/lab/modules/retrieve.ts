// window 只提供最近事件；typed 额外提供持续承诺。
export default function run(input: any) {
  const visible = input.outputs.observe.events;
  const events = input.config.windowSize === 0 ? [] : visible.slice(-input.config.windowSize);
  const commitments = input.config.memory === 'typed' ? (input.memory.commitments ?? []) : [];
  return {
    events: events.map((e: any) => ({ id: e.eventId, text: e.summary })),
    commitments: commitments.map((c: any) => input.config.provenance ? c : {
      commitmentId: c.commitmentId, summary: c.summary, status: c.status
    }),
    omittedEvents: visible.length - events.length
  };
}

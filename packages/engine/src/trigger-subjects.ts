import type { Ctx } from './ctx';
import type { DecisionRequest } from './decisions';
import type { ObjectId } from './ids';
import type { GameState } from './state';

/** Subjects remain referenced while queued, choosing targets, stacked or resolving. */
export function referencedSubjects(state: GameState): Set<ObjectId> {
  const ids = new Set<ObjectId>();
  const add = (id: ObjectId | null | undefined) => { if (id != null) ids.add(id); };
  for (const batch of state.triggerBatches) for (const item of batch.items) add(item.subject);
  for (const item of state.stack) add(item.subject);
  add(state.resolution?.env.subject);
  const decision = (p: DecisionRequest | null) => {
    if (p?.kind === 'targets' && p.context.kind === 'trigger') add(p.context.subject);
  };
  decision(state.pending);
  decision(state.suspended);
  for (const p of state.open ?? []) decision(p);
  return ids;
}

/** Sources remain referenced while their ability is queued, choosing targets, stacked or resolving. */
export function referencedSources(state: GameState): Set<ObjectId> {
  const ids = new Set<ObjectId>();
  const add = (id: ObjectId | null | undefined) => { if (id != null) ids.add(id); };
  for (const batch of state.triggerBatches) for (const item of batch.items) add(item.objectId);
  for (const item of state.stack) add(item.objectId);
  add(state.resolution?.env.self);
  const decision = (p: DecisionRequest | null) => {
    if (p?.kind === 'targets' && p.context.kind === 'trigger') add(p.context.objectId);
  };
  decision(state.pending);
  decision(state.suspended);
  for (const p of state.open ?? []) decision(p);
  return ids;
}

/** This is transient trigger memory, not an ever-growing history of moved cards. */
export function pruneSubjectMemory(ctx: Ctx): void {
  pruneSourceMemory(ctx);
  const memory = ctx.state.departedSubjectSubtypes;
  if (!memory) return;
  const refs = referencedSubjects(ctx.state);
  const stale = Object.keys(memory).map(Number).filter(id => !refs.has(id));
  if (!stale.length) return;
  ctx.set(d => {
    for (const id of stale) delete d.departedSubjectSubtypes![id];
    if (!Object.keys(d.departedSubjectSubtypes!).length) delete d.departedSubjectSubtypes;
  });
}

function pruneSourceMemory(ctx: Ctx): void {
  const memory = ctx.state.departedSourcePower;
  if (!memory) return;
  const refs = referencedSources(ctx.state);
  const stale = Object.keys(memory).map(Number).filter(id => !refs.has(id));
  if (!stale.length) return;
  ctx.set(d => {
    for (const id of stale) delete d.departedSourcePower![id];
    if (!Object.keys(d.departedSourcePower!).length) delete d.departedSourcePower;
  });
}

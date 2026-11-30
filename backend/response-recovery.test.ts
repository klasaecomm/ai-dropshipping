import { expect, it } from 'vitest';
import { missingResponseRecoveryInfo, assertMissingResponseAcknowledgement } from './response-recovery';
const session = { status: 'interrupted', step: 3, max_steps: 24, reserved_usd: 2.75, budget_usd: 12 };
const call = { id: 'review1', tool: 'inspect_media', paid: true, status: 'uncertain', error: 'HTTP 502 overload' };
it('offers explicit recovery for a missing assessment without declaring its cost known', () => {
  expect(missingResponseRecoveryInfo(session, [call])).toEqual({can_continue_after_missing_response: true, can_restart_after_missing_response: true, missing_response_call_ids: ['review1']});
  expect(assertMissingResponseAcknowledgement(session, [call], ['review1'])).toEqual(['review1']);
  expect(() => assertMissingResponseAcknowledgement(session, [call], ['old-call'])).toThrow('Stan poprzedniej próby');
});
it.each(['generate_image', 'generate_video', 'generate_voice', 'search_brand_ads'])('cannot acknowledge and replay a lost %s operation through response recovery', tool => {
  expect(missingResponseRecoveryInfo(session, [{...call, tool}]).can_restart_after_missing_response).toBe(false);
  expect(() => assertMissingResponseAcknowledgement(session, [{...call, tool}], ['review1'])).toThrow('Nie można');
});
it('keeps live calls and known jobs blocked and offers a fresh version when the old budget is spent', () => {
  expect(missingResponseRecoveryInfo(session, [{...call, status: 'reserved'}]).can_continue_after_missing_response).toBe(false);
  expect(missingResponseRecoveryInfo(session, [{...call, provider_checkpoint: {operation_id: 'known-job'}}]).can_restart_after_missing_response).toBe(false);
  const exhausted = {...session, reserved_usd: 12, step: 24};
  expect(missingResponseRecoveryInfo(exhausted, [call])).toMatchObject({can_continue_after_missing_response: false, can_restart_after_missing_response: true});
  expect(() => assertMissingResponseAcknowledgement(exhausted, [call], ['review1'])).toThrow();
  expect(assertMissingResponseAcknowledgement(exhausted, [call], ['review1'], true)).toEqual(['review1']);
});

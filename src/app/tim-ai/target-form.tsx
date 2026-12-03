// AK-9a: "Tolak" on a proposed weekly target, with the required note. Used on the agent's page and in the inbox, so both write
// through the same action and rule (rejectTarget).
import { Act, Area, Submit } from '../calon-mitra/ui';
import { rejectTargetAction } from './actions';

export function RejectTargetForm({ agent, target }: { agent: string; target: string }) {
  return (
    <Act action={rejectTargetAction} hidden={{ agent, target }}>
      <Area label="Alasan menolak target (wajib)" name="catatan" required maxLength={300} />
      <Submit tone="secondary">Tolak target</Submit>
    </Act>
  );
}

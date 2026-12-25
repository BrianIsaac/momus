import type { ReactElement } from 'react';
import type { Nudge as ShownNudge } from '../../shared/nudge/types';
import './Nudge.css';

/**
 * The line a nudge appears in. It makes no sound, and a screen reader says it when it has finished
 * what it is saying.
 *
 * It keeps its place while it is empty, so that nothing moves when a nudge comes or goes, and so that
 * a screen reader already knows the line. Draw it for as long as the person answers.
 *
 * @param props.nudge - The nudge to show, or null for none.
 */
export function Nudge({ nudge }: { nudge: Pick<ShownNudge, 'sentence'> | null }): ReactElement {
  return (
    <p className="nudge" role="status">
      {nudge && <span className="nudge-line">{nudge.sentence}</span>}
    </p>
  );
}

/**
 * The switch with which the person turns nudges on and off.
 *
 * @param props.isOn - Whether they are on.
 * @param props.onChange - Told what the person wants.
 */
export function NudgeSwitch({
  isOn,
  onChange,
}: {
  isOn: boolean;
  onChange: (isOn: boolean) => void;
}): ReactElement {
  return (
    <label className="nudge-switch">
      <input type="checkbox" checked={isOn} onChange={(event) => onChange(event.target.checked)} />
      Show nudges while I answer
    </label>
  );
}

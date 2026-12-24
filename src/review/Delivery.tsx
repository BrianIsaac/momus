import { type ReactElement, useId } from 'react';
import { describeDelivery } from '../../shared/delivery/describe';
import type { Delivery as Measures } from '../../shared/delivery/measure';
import './Delivery.css';

/**
 * What could be heard in one answer: counts and times, each with the words it came from.
 *
 * @param props.delivery - The measures of the answer, from `measureDelivery`.
 */
export function Delivery({ delivery }: { delivery: Measures }): ReactElement {
  const headingId = useId();

  return (
    <section className="delivery" aria-labelledby={headingId}>
      <h2 id={headingId}>Delivery</h2>
      <dl>
        {describeDelivery(delivery).map(({ label, sentence, from, note }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{sentence}</dd>
            {from.length > 0 && (
              <dd>
                <ul>
                  {from.map((place, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: the same words can be said twice, and the list never changes order.
                    <li key={index}>{place}</li>
                  ))}
                </ul>
              </dd>
            )}
            {note && <dd className="delivery-note">{note}</dd>}
          </div>
        ))}
      </dl>
    </section>
  );
}

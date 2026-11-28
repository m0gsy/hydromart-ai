// AI-24a: how a document reads, for staff: the resolved blocks (a template against today's claims, or a quote's frozen
// snapshot) and the fixed footer. Plain text only; the public page of AI-24b renders the same snapshot.
import { docFooter, type SnapshotItem } from '@/lib/docs/rules';

export function Preview({ items, label }: { items: readonly SnapshotItem[]; label: string }) {
  return (
    <article className="mt-2 max-w-3xl rounded-hm border border-rule p-4">
      {items.map((b, i) => {
        const key = `${i}:${b.type}`;
        if (b.type === 'HEADING') return b.level === 2 ? <h3 key={key} className="type-h2 mt-3">{b.text}</h3> : <h4 key={key} className="mt-3 font-semibold">{b.text}</h4>;
        if (b.type === 'PARAGRAPH') return <p key={key} className="mt-2 whitespace-pre-line">{b.text}</p>;
        if (b.type === 'LIST' || b.type === 'STEPS') {
          const List = b.type === 'LIST' ? 'ul' : 'ol';
          return <List key={key} className={`mt-2 pl-6 ${b.type === 'LIST' ? 'list-disc' : 'list-decimal'}`}>{b.items.map((x) => <li key={x}>{x}</li>)}</List>;
        }
        return (
          <p key={key} className="mt-2">
            {b.text}
            <span className="type-caption block text-text-2">{b.sourceLabel}</span>
          </p>
        );
      })}
      <p className="type-caption mt-4 border-t border-rule pt-2 text-text-2">{docFooter(label)}</p>
    </article>
  );
}

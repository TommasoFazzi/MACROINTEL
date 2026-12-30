import Dialog from '@/components/ui/Dialog';
import Row from '@/components/ui/Row';
import { QUESTION_KINDS } from '@/lib/oracleQuestions';

interface OracleGuideModalProps {
  open: boolean;
  onClose: () => void;
  onQuerySelect: (q: string) => void;
}

export function OracleGuideModal({ open, onClose, onQuerySelect }: OracleGuideModalProps) {
  return (
    <Dialog open={open} onClose={onClose} title="How to use Oracle">
      <p className="leading-relaxed">
        Ask in plain language. Oracle remembers the conversation, so you can follow up without repeating yourself.
        Numbers in the answer open the matching source. A complex question can take up to 30 seconds.
      </p>
      <h3 className="mb-1 mt-7 text-lg">What you can ask</h3>
      <ul className="hits">
        {QUESTION_KINDS.map((kind) => (
          <li key={kind.label}>
            <Row
              title={kind.label}
              note={
                <>
                  {kind.description}
                  <span className="mt-1 block text-foreground">“{kind.example}”</span>
                </>
              }
              onClick={() => onQuerySelect(kind.example)}
            />
          </li>
        ))}
      </ul>
      <h3 className="mb-2 mt-7 text-lg">Narrowing the search</h3>
      <p className="leading-relaxed">In Filters you can choose the period, the countries and which texts to search.</p>
    </Dialog>
  );
}

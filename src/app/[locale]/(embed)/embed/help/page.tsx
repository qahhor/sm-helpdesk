import { HelpView } from '@/ui/widget/HelpView';
import { WidgetFrame } from '@/ui/widget/WidgetFrame';

export default function EmbedHelpPage() {
  return (
    <WidgetFrame active="help">
      <HelpView />
    </WidgetFrame>
  );
}

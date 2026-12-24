import { handleWidgetSuggest } from '@/modules/hdk/api/widget';
import { problemForSuggest } from '@/modules/hdp/api/client';
import { createWidgetTrace } from './trace';

// Подсказка решений в панели виджета (план M6, задача 5). Только токен виджета в заголовке Authorization: страницы
// портала зовут подсказку серверным действием по сессии. Проверки, пределы и исходы: в handleWidgetSuggest.
// Ответ дополняется известной проблемой (план M5c, решение 13): подсказку и проблему собирает этот обработчик,
// вызывая модуль знаний и модуль проблем по отдельности.
export const dynamic = 'force-dynamic';
const trace = createWidgetTrace(process.env);

export function POST(request: Request): Promise<Response> {
  const run = (identify?: (body: unknown) => void) => handleWidgetSuggest(request, {
    extra: async (ctx, body) => {
      identify?.(body);
      return { knownProblem: await problemForSuggest(ctx.actor, body) };
    },
  });
  return trace ? trace(run) : run();
}

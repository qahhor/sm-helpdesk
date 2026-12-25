import type { CodeLanguage } from '@/modules/hdk/api/doc-rules';

// Подсветка кода статьи (план HDK3, А5). Небольшой свой разбор вместо библиотеки: языков 14, список закрыт
// (CODE_LANGUAGES), а раскрасить нужно комментарии, строки, числа, ключевые слова и имена полей. Ошибка разбора стоит
// только цвета: текст блока возвращается без изменений (тест сверяет склейку частей с исходным текстом). Работает на
// сервере, браузер читателя получает готовые элементы span. Правила линейные: без вложенных повторов, поэтому длинный
// или оборванный код не задерживает страницу.

export type TokenKind = 'comment' | 'string' | 'number' | 'keyword' | 'name';
export type CodeToken = { text: string; kind?: TokenKind };

type Rule = { kind: TokenKind; re: RegExp };
type Grammar = { rules: Rule[]; keywords?: ReadonlySet<string>; anyCase?: boolean };

const words = (list: string) => new Set(list.split(' '));
const C_COMMENT: Rule[] = [{ kind: 'comment', re: /\/\/[^\n]*/y }, { kind: 'comment', re: /\/\*(?:[^*]|\*(?!\/))*(?:\*\/)?/y }];
const HASH: Rule = { kind: 'comment', re: /#[^\n]*/y };
const DOUBLE: Rule = { kind: 'string', re: /"(?:[^"\\\n]|\\.)*"/y };
const SINGLE: Rule = { kind: 'string', re: /'(?:[^'\\\n]|\\.)*'/y };
const BACKTICK: Rule = { kind: 'string', re: /`(?:[^`\\]|\\[\s\S])*`/y };

const JS = 'async await break case catch class const continue default delete do else export extends false finally for from function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while yield';
const GRAMMARS: Record<CodeLanguage, Grammar> = {
  text: { rules: [] },
  bash: { rules: [HASH, DOUBLE, SINGLE], keywords: words('case cd curl do done echo elif else esac exit export fi for function if in local return set sudo then until while') },
  http: { rules: [{ kind: 'name', re: /^[A-Za-z][A-Za-z0-9-]*(?=:)/my }, { kind: 'keyword', re: /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)(?= )/my }] },
  json: { rules: [{ kind: 'name', re: /"(?:[^"\\\n]|\\.)*"(?=\s*:)/y }, DOUBLE], keywords: words('true false null') },
  xml: { rules: [{ kind: 'comment', re: /<!--(?:[^-]|-(?!->))*(?:-->)?/y }, { kind: 'name', re: /<[/?!]?[\p{L}_][\p{L}\p{N}_.:-]*|[/?]?>/uy }, DOUBLE, SINGLE] },
  yaml: { rules: [HASH, { kind: 'name', re: /(?<=^[ \t-]*)[\p{L}_][\p{L}\p{N}_./-]*(?=:(?:\s|$))/muy }, DOUBLE, SINGLE], keywords: words('true false null yes no') },
  sql: { rules: [{ kind: 'comment', re: /--[^\n]*/y }, C_COMMENT[1]!, { kind: 'string', re: /'(?:[^']|'')*'/y }], anyCase: true, keywords: words('all alter and as asc begin between by case commit constraint create cross declare default delete desc distinct drop else end exception exists false for foreign from function full group having if in index inner insert into is join key left like limit loop not null offset on or order outer primary procedure references replace return right rollback select set table then trigger true union unique update using values view when where with') },
  javascript: { rules: [...C_COMMENT, DOUBLE, SINGLE, BACKTICK], keywords: words(JS) },
  typescript: { rules: [...C_COMMENT, DOUBLE, SINGLE, BACKTICK], keywords: words(`${JS} any as boolean declare enum implements interface keyof namespace never number private protected public readonly satisfies string type unknown`) },
  python: { rules: [HASH, { kind: 'string', re: /"""(?:[^"]|"(?!""))*(?:""")?/y }, DOUBLE, SINGLE], keywords: words('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield') },
  php: { rules: [...C_COMMENT, HASH, DOUBLE, SINGLE], keywords: words('abstract array as break case catch class const continue default do echo else elseif extends false final finally fn for foreach function if implements interface match namespace new null private protected public readonly return static string switch throw trait true try use void while') },
  csharp: { rules: [...C_COMMENT, DOUBLE, SINGLE], keywords: words('abstract as async await base bool break byte case catch char class const continue decimal default do double else enum false finally float for foreach if in int interface internal is long namespace new null object out override private protected public readonly record ref return sealed static string struct switch this throw true try using var virtual void while') },
  java: { rules: [...C_COMMENT, DOUBLE, SINGLE], keywords: words('abstract boolean break byte case catch char class const continue default do double else enum extends false final finally float for if implements import instanceof int interface long new null package private protected public record return short static super switch synchronized this throw throws true try var void while') },
  bsl: { rules: [C_COMMENT[0]!, { kind: 'string', re: /"(?:[^"]|"")*"/y }], anyCase: true, keywords: words('возврат выполнить для если знач и из или иначе иначеесли исключение истина каждого конецесли конецпопытки конецпроцедуры конецфункции конеццикла ложь не неопределено новый перем по пока попытка прервать продолжить процедура тогда функция цикл экспорт and do each else elsif enddo endfunction endif endprocedure endtry except export false for function if in new not or procedure return then to true try undefined val var while') },
};
const NUMBER = /0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const WORD = /[\p{L}_$][\p{L}\p{N}_$]*/uy;

const at = (re: RegExp, code: string, index: number): string | null => {
  re.lastIndex = index;
  return re.exec(code)?.[0] || null;
};

export function highlightCode(code: string, language: CodeLanguage): CodeToken[] {
  const grammar = GRAMMARS[language];
  const tokens: CodeToken[] = [];
  let plain = '';
  const push = (text: string, kind?: TokenKind) => {
    if (!kind) {
      plain += text;
      return;
    }
    if (plain) tokens.push({ text: plain });
    plain = '';
    tokens.push({ text, kind });
  };
  const marked = grammar.rules.length > 0;
  const literals = marked && language !== 'xml' && language !== 'http';
  for (let index = 0; index < code.length; ) {
    const rule = grammar.rules.find(({ re }) => at(re, code, index) !== null);
    if (rule) {
      const text = at(rule.re, code, index)!;
      push(text, rule.kind);
      index += text.length;
      continue;
    }
    const word = marked ? at(WORD, code, index) : null;
    if (word) {
      push(word, literals && grammar.keywords?.has(grammar.anyCase ? word.toLocaleLowerCase('ru') : word) ? 'keyword' : undefined);
      index += word.length;
      continue;
    }
    const number = literals ? at(NUMBER, code, index) : null;
    const text = number ?? String.fromCodePoint(code.codePointAt(index)!);
    push(text, number ? 'number' : undefined);
    index += text.length;
  }
  if (plain) tokens.push({ text: plain });
  return tokens;
}

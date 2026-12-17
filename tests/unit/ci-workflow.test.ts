import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import { parse } from 'yaml';

// Проверки GitHub Actions включены решением владельца от 24.11.2026 (решение 0041, пункт 6; до этого решение 0011).
const wf = parse(readFileSync('.github/workflows/ci.yml', 'utf8'));
// Выкладка и откат (ТЗ 13.6, шаги 7-8; решение 0187).
const deployText = readFileSync('.github/workflows/deploy.yml', 'utf8');
const deploy = parse(deployText);
// Еженедельная проверка зависимостей и секретов (план AU2, И3-9).
const audit = parse(readFileSync('.github/workflows/audit.yml', 'utf8'));
const dockerfile = readFileSync('Dockerfile', 'utf8');
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));

test('шесть задач и замороженный lock-файл', () => {
  expect(Object.keys(wf.jobs).sort()).toEqual(['check', 'e2e', 'image', 'integration', 'lighthouse', 'security']);
  expect(JSON.stringify(wf)).toContain('--frozen-lockfile');
});

test('сторонние действия закреплены по хешу', () => {
  const uses = [...JSON.stringify([wf, deploy, audit]).matchAll(/"uses":"([^"]+)"/g)].map((m) => m[1]);
  expect(uses.length).toBeGreaterThan(0);
  expect(uses.filter((u) => !/@[0-9a-f]{40}$/.test(u))).toEqual([]);
});

test('GitHub Actions включён: настройка лежит в .github/workflows, выключенной копии нет', () => {
  expect(readdirSync('.github/workflows').sort()).toEqual(['audit.yml', 'ci.yml', 'deploy.yml']);
  expect(existsSync('.github/workflows-disabled')).toBe(false);
});

test('у задач только право чтения репозитория', () => {
  expect(wf.permissions).toEqual({ contents: 'read' });
});

test('запуск на каждую отправку и каждый запрос на слияние', () => {
  // Разборщик YAML читает ключ `on` как логическое значение true.
  const triggers = wf.on ?? wf.true;
  expect(Object.keys(triggers).sort()).toEqual(['pull_request', 'push']);
});

test('контейнер не работает от root', () => {
  expect(dockerfile).toMatch(/^USER 1001:1001$/m);
  expect(dockerfile.trimEnd().split('\n').at(-1)).toBe('CMD ["node", "server.js"]');
});

test('файлы приложения принадлежат root: процесс не может их изменить (проверка main, S10)', () => {
  expect(dockerfile).not.toMatch(/--chown/);
  // Писать процессу можно только в каталог кеша Next.js.
  expect(dockerfile).toMatch(/^RUN mkdir -p \.next\/cache && chown 1001:1001 \.next\/cache$/m);
});

test('базовый образ закреплён по digest (проверка main, S10)', () => {
  expect(dockerfile).toMatch(/^ARG NODE_IMAGE=node:[0-9.]+-slim@sha256:[0-9a-f]{64}$/m);
});

test('образ собран на той же версии Node.js и pnpm, что и проект', () => {
  const node = readFileSync('.node-version', 'utf8').trim();
  expect(dockerfile).toContain(`node:${node}-`);
  expect(dockerfile).toContain(pkg.packageManager);
});

test('телеметрия Next.js выключена в образе и в CI', () => {
  expect(dockerfile).toContain('NEXT_TELEMETRY_DISABLED=1');
  expect(wf.env.NEXT_TELEMETRY_DISABLED).toBe('1');
});

test('в образ не попадают секреты и лишние файлы', () => {
  const ignore = readFileSync('.dockerignore', 'utf8').split('\n');
  for (const line of ['.env*', '.git', 'node_modules', 'tests', 'docs']) expect(ignore).toContain(line);
});

test('команда hub попадает в образ', () => {
  expect(dockerfile).toMatch(/^COPY --from=build \/app\/dist\/hub\.mjs \.\/hub\.mjs$/m);
  expect(pkg.scripts.build).toContain('scripts/build-cli.mjs');
});

test('браузерные тесты в CI готовят окружение так же, как на машине разработчика', () => {
  // Файл .env с одноразовыми значениями создаётся до сборки; базу, роли, миграции и ложные серверы Smartup готовит
  // tests/e2e/global-setup.ts. Отдельной базы и своих ключей у задачи нет: два способа подготовки расходились.
  expect(wf.jobs.e2e.env).toBeUndefined();
  expect(wf.jobs.e2e.services).toBeUndefined();
  const steps = (wf.jobs.e2e.steps as { run?: string }[]).map((step) => step.run ?? '');
  const envFile = steps.indexOf('node scripts/dev-up.mjs --env-only');
  expect(envFile).toBeGreaterThan(-1);
  expect(envFile).toBeLessThan(steps.indexOf('pnpm build'));
  expect(steps.indexOf('pnpm build')).toBeLessThan(steps.indexOf('pnpm test:e2e'));
});

test('замер бюджета идёт после подготовки базы разработки, Lighthouse в задаче e2e больше нет', () => {
  // Бюджет открывает страницу входа, а она читает базу из .env. Браузерные тесты готовят только свою базу hub_e2e.
  const steps = (wf.jobs.e2e.steps as { run?: string }[]).map((step) => step.run ?? '');
  const prepare = steps.indexOf('node scripts/dev-up.mjs --prepare');
  expect(prepare).toBeGreaterThan(-1);
  expect(prepare).toBeLessThan(steps.indexOf('pnpm budget'));
  expect(steps).not.toContain('pnpm lighthouse');
});

test('Lighthouse после входа идёт отдельной задачей CI на базе браузерных тестов (решения 0188 и 0197)', () => {
  const job = wf.jobs.lighthouse;
  const steps = (job.steps as { run?: string; if?: string; with?: { path?: string } }[]);
  const runs = steps.map((step) => step.run ?? '');
  const envFile = runs.indexOf('node scripts/dev-up.mjs --env-only');
  expect(envFile).toBeGreaterThan(-1);
  expect(envFile).toBeLessThan(runs.indexOf('pnpm build'));
  expect(runs.indexOf('pnpm exec playwright install --with-deps chromium')).toBeLessThan(runs.indexOf('pnpm lighthouse'));
  expect(runs.indexOf('pnpm build')).toBeLessThan(runs.indexOf('pnpm lighthouse'));
  // Базу hub_e2e и ложные серверы готовит сам Playwright: базы разработки задаче не нужно.
  expect(runs).not.toContain('node scripts/dev-up.mjs --prepare');
  // Отчёты сохраняются и при успехе: в них медианы замеров. Куки в них нет (tests/e2e/lighthouse.spec.ts).
  const upload = steps.find((step) => step.with?.path === 'test-results/lighthouse');
  expect(upload?.if).toBe('always()');
});

test('Lighthouse запускается проектом Playwright: старой настройки lhci и своего сервера нет', () => {
  expect(existsSync('lighthouserc.json')).toBe(false);
  expect(existsSync('scripts/lighthouse-server.mjs')).toBe(false);
  expect(pkg.scripts.lighthouse).toBe('LIGHTHOUSE=1 playwright test --project=lighthouse --trace off');
});

test('проект lighthouse есть только с LIGHTHOUSE=1, зависит от setup, остальные проекты его файл не берут', async () => {
  process.env.LIGHTHOUSE = '1';
  vi.resetModules();
  const { default: config } = await import('../../playwright.config');
  delete process.env.LIGHTHOUSE;
  const lighthouse = config.projects?.find((p) => p.name === 'lighthouse');
  expect(lighthouse?.dependencies).toEqual(['setup']);
  expect(String(lighthouse?.testMatch)).toContain('lighthouse');
  for (const name of ['phone', 'desktop', 'narrow']) {
    const project = config.projects?.find((p) => p.name === name);
    expect((project?.testIgnore as RegExp[]).some((re) => re.test('tests/e2e/lighthouse.spec.ts')), name).toBe(true);
  }
  vi.resetModules();
  const { default: plain } = await import('../../playwright.config');
  expect(plain.projects?.some((p) => p.name === 'lighthouse')).toBe(false);
});

test('контейнер в задаче image получает все обязательные переменные окружения (итоговая проверка M1)', () => {
  const run = (wf.jobs.image.steps as { run?: string }[]).map((step) => step.run ?? '').join('\n');
  const passed = new Set([...run.matchAll(/--env ([A-Z_]+)=/g)].map((m) => m[1]));
  for (const name of ['HUB_URL', 'HUB_DOMAIN', 'DATABASE_URL_APP', 'DATABASE_URL_AUTH', 'BETTER_AUTH_SECRET', 'ENCRYPTION_KEY'])
    expect(passed, name).toContain(name);
});

test('проект webkit не получает флаги запуска Chromium: WebKit с ними не стартует', async () => {
  process.env.PW_WEBKIT = '1';
  vi.resetModules();
  const { default: config } = await import('../../playwright.config');
  const webkit = config.projects?.find((p) => p.name === 'webkit');
  expect(webkit).toBeDefined();
  // Свои параметры проекта заменяют общие целиком: смотрим то, что получит браузер.
  const args = (webkit?.use?.launchOptions ?? config.use?.launchOptions)?.args ?? [];
  expect(args).not.toContain('--font-render-hinting=none');
});

type Step = { run?: string; env?: Record<string, string>; uses?: string };
const deploySteps = (job: string) => deploy.jobs[job].steps as Step[];

test('выкладка: staging по тегу или вручную, production только вручную, права только на чтение', () => {
  const triggers = deploy.on ?? deploy.true;
  expect(Object.keys(triggers).sort()).toEqual(['push', 'workflow_dispatch']);
  expect(triggers.push).toEqual({ tags: ['v*'] });
  expect(triggers.workflow_dispatch.inputs.target.options).toEqual(['staging', 'production']);
  expect(triggers.workflow_dispatch.inputs.action.options).toEqual(['deploy', 'rollback']);
  expect(deploy.permissions).toEqual({ contents: 'read' });
  // Начатая выкладка не прерывается следующей: обрыв посреди миграций хуже очереди.
  expect(deploy.concurrency['cancel-in-progress']).toBe(false);
  expect(Object.keys(deploy.jobs).sort()).toEqual(['production', 'staging', 'verify']);
});

test('production идёт через окружение production (подтверждение ревьюера) и только по ручному запуску', () => {
  const prod = deploy.jobs.production;
  expect(prod.environment.name).toBe('production');
  expect(prod.if).toContain("github.event_name == 'workflow_dispatch'");
  expect(prod.if).toContain("inputs.target == 'production'");
  expect(deploy.jobs.staging.environment.name).toBe('staging');
  expect(deploy.jobs.staging.if).not.toContain('production');
  // Окружение production назначено только одному заданию: другого пути на production нет.
  const envs = Object.values(deploy.jobs as Record<string, { environment?: { name: string } }>).map((job) => job.environment?.name);
  expect(envs.filter((name) => name === 'production')).toHaveLength(1);
});

test('секреты выкладки только по имени, значений и подстановок в командах нет', () => {
  const names = new Set([...deployText.matchAll(/secrets\.([A-Z_]+)/g)].map((m) => m[1]));
  expect([...names].sort()).toEqual(['DEPLOY_HOST', 'DEPLOY_KNOWN_HOSTS', 'DEPLOY_SSH_KEY', 'DEPLOY_USER']);
  expect(deployText).not.toMatch(/BEGIN [A-Z ]*PRIVATE KEY|ssh-(ed25519|rsa) AAAA/);
  for (const job of Object.keys(deploy.jobs)) {
    for (const step of deploySteps(job)) {
      // Значения из выражений идут в команды только через env: подстановка в текст команды открывает внедрение.
      expect(step.run ?? '', `${job}: ${step.run}`).not.toContain('${{');
    }
  }
});

test('выкладка: ключ узла сверяется, образы не уходят в реестр, на сервере работает scripts/ops/deploy.sh', () => {
  expect(deployText).not.toMatch(/ssh-keyscan|StrictHostKeyChecking=no|docker (push|login)/);
  for (const job of ['staging', 'production']) {
    const run = deploySteps(job).map((step) => step.run ?? '').join('\n');
    expect(run, job).toContain('StrictHostKeyChecking=yes');
    expect(run, job).toContain('< scripts/ops/deploy.sh');
    expect(deploy.jobs[job].needs).toBe('verify');
  }
  const verify = deploySteps('verify').map((step) => step.run ?? '').join('\n');
  expect(verify).toContain('git merge-base --is-ancestor HEAD origin/main');
  expect(verify).toContain("docker image inspect --format '{{.Id}}'");
});

test('выкладка проверяет digest сценарием: свои образы по Dockerfile, сторонние по compose (план AU2, И3-8; аудит, S6)', () => {
  const verify = deploySteps('verify').map((step) => step.run ?? '').join('\n');
  expect(verify).toContain('node scripts/ops/image-digests.mjs');
  // Прежняя проверка grep падала на каждом теге: KB_EXPORT_IMAGE и ASR_IMAGE собираются на сервере и digest не имеют.
  expect(verify).not.toContain("grep -v 'HUB_IMAGE'");
});

test('SBOM образа портала сохраняется артефактом выкладки, без подписи и без реестра (план AU2, И3-8; вопрос 4)', () => {
  const steps = deploySteps('verify');
  const run = steps.map((step) => step.run ?? '').join('\n');
  expect(run).toContain('--driver docker-container');
  expect(run).toMatch(/docker buildx build [^\n]*--sbom=true[^\n]*--output "type=tar,dest=/);
  expect(run).toMatch(/tar -xf [^\n]* sbom\.spdx\.json/);
  const upload = steps.find((step) => step.uses?.startsWith('actions/upload-artifact@'));
  expect(upload).toBeDefined();
  expect(JSON.stringify(upload)).toContain('sbom.spdx.json');
  expect(run).not.toMatch(/cosign|docker (push|login)/);
});

test('еженедельная проверка: раз в неделю и вручную, pnpm audit и gitleaks, право только на чтение (план AU2, И3-9)', () => {
  const triggers = audit.on ?? audit.true;
  expect(Object.keys(triggers).sort()).toEqual(['schedule', 'workflow_dispatch']);
  expect(triggers.schedule).toHaveLength(1);
  expect(triggers.schedule[0].cron).toMatch(/^\d+ \d+ \* \* [0-6]$/);
  expect(audit.permissions).toEqual({ contents: 'read' });
  const text = JSON.stringify(audit);
  expect(text).toContain('pnpm audit --audit-level high');
  expect(text).toContain('gitleaks/gitleaks-action@');
  // Те же шаги, что у задачи security в ci.yml: расписание ловит уязвимости, когда отправок в репозиторий нет.
  expect(JSON.stringify(Object.values(audit.jobs as Record<string, { steps: unknown }>).map((job) => job.steps))).toBe(JSON.stringify([wf.jobs.security.steps]));
});

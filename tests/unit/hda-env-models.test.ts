import { expect, test } from 'vitest';
import { EnvError } from '@/env';
import { checkAiEnvModels } from '@/modules/hda/testing';

// Модели из окружения фонового процесса (разбор модуля hda, план MR3, задача Н): AI_MODEL_FAST и AI_MODEL_QUALITY
// сверяются с закрытым списком при запуске. Опечатка давала http_404 на каждом вызове, и все обращения уходили людям,
// а неизвестная модель считалась по самой дорогой цене.

test('модели из списка и пустое окружение проходят', () => {
  expect(() => checkAiEnvModels({ mode: 'none' })).not.toThrow();
  expect(() => checkAiEnvModels({ mode: 'stub' })).not.toThrow();
  expect(() => checkAiEnvModels({ mode: 'anthropic', apiKey: 'k', models: {} })).not.toThrow();
  expect(() => checkAiEnvModels({ mode: 'anthropic', apiKey: 'k', models: { fast: 'claude-haiku-5-5', quality: 'claude-sonnet-5-5' } })).not.toThrow();
});

test('неизвестная модель останавливает запуск понятной ошибкой с именем переменной', () => {
  const run = () => checkAiEnvModels({ mode: 'anthropic', apiKey: 'k', models: { fast: 'claude-haiku-5-5', quality: 'claude-sonet-5-5' } });
  expect(run).toThrow(EnvError);
  expect(run).toThrow(/AI_MODEL_QUALITY/);
  expect(run).toThrow(/claude-sonnet-5-5/);
});

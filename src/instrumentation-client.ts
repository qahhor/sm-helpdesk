import { captureMobileContext } from '@/ui/widget/mobile-context';

// Выполняется в браузере до старта маршрутизатора Next.js и оживления страницы.
// Токен контекста страницы мобильного приложения ловится здесь, иначе он мог потеряться (решение 0189).
captureMobileContext();

/** Читает файл с теми же правами, что и статью. Созданный адрес blob живёт до ухода с её страницы. */
export function loadWidgetImage(request: (path: string) => Promise<Response>, path: string, show: (src: string) => void): () => void {
  let active = true;
  let src: string | undefined;
  void request(path).then(async (response) => {
    if (!active || !response.ok) return;
    const file = await response.blob();
    if (!active) return;
    src = URL.createObjectURL(file);
    show(src);
  }).catch(() => undefined);
  return () => {
    active = false;
    if (src) URL.revokeObjectURL(src);
  };
}

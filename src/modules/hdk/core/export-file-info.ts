import 'server-only';
export const fileKey = (id: string) => `files/exports/${id}`;
export const formats = {
  markdown: { ext: 'md', mime: 'text/markdown; charset=utf-8' },
  docx: { ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  pdf: { ext: 'pdf', mime: 'application/pdf' },
};

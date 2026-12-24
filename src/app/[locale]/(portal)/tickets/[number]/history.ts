type Opening = {
  createdOn: Date;
  isMine: boolean;
  description: string;
  attachments: readonly unknown[];
  hasEarlier: boolean;
  messages: readonly {
    createdOn: Date;
    authorType: string;
    isMine: boolean;
    isAuto: boolean;
    isProblemUpdate: boolean;
    body: string;
  }[];
};

// Иногда исходный вопрос также записан как сообщение. Пропускаем только копию описания,
// никогда не объединяем сообщения между собой. Без совпадения автора по имени не судим.
export function openingMessageMatches(ticket: Opening): boolean {
  const first = ticket.messages[0];
  return !ticket.hasEarlier && ticket.isMine && ticket.attachments.length === 0
    && first !== undefined && first.authorType === 'client' && first.isMine && !first.isAuto && !first.isProblemUpdate
    && first.createdOn.getTime() === ticket.createdOn.getTime() && first.body === ticket.description;
}

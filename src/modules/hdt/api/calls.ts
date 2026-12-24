import 'server-only';

// Модуль hdt, слой api: звонки в обращениях (веха C6; CH-47, CH-48, CH-51; решение 0271). Узкий файл для модуля
// каналов (hdh): событие звонка в транзакции разбора, пропущенный звонок, обращение "Пропущенный звонок", открытые
// обращения клиента для карточки звонка.

export {
  activeTicketOfAuthor,
  addCallSummaryTx,
  addCallTx,
  addMissedCall,
  addOutgoingCall,
  type CallEventPayload,
  callJournalTicketsTx,
  callTarget,
  newMissedCallTicket,
  openTicketsOfUser,
  ticketForCallTx,
  ticketForOutgoingCall,
  ticketNumbers,
} from '../core/calls';

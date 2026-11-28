'use server';

import {
  createInternalTicket,
  getCreateTicketMetaServer,
  getTicketDetailBundleServer,
  getWorkspaceTicketByIdServer,
  listWorkspaceTicketsServer,
  transitionTicketStatus,
  updateTicketMetadataField,
} from './service';
import type {
  CreateInternalTicketInput,
  ListWorkspaceTicketsInput,
  TransitionTicketInput,
  UpdateTicketFieldInput,
} from './schemas';

export async function createInternalTicketAction(input: CreateInternalTicketInput) {
  return createInternalTicket(input);
}

export async function transitionTicketAction(input: TransitionTicketInput) {
  return transitionTicketStatus(input);
}

export async function updateTicketFieldAction(input: UpdateTicketFieldInput) {
  return updateTicketMetadataField(input);
}

export async function getCreateTicketMetaAction(projectId?: string | null) {
  return getCreateTicketMetaServer(projectId);
}

export async function listWorkspaceTicketsAction(input: ListWorkspaceTicketsInput) {
  return listWorkspaceTicketsServer(input);
}

export async function getWorkspaceTicketByIdAction(ticketId: string) {
  return getWorkspaceTicketByIdServer(ticketId);
}

export async function getTicketDetailBundleAction(ticketId: string) {
  return getTicketDetailBundleServer(ticketId);
}

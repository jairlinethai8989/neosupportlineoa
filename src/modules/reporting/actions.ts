'use server';

import {
  exportAnalyticsTicketsServer,
  exportDashboardTicketsServer,
  getAgentAnalyticsServer,
  getAnalyticsDashboardServer,
  getCustomerTicketHistoryServer,
  getEvaluation360BundleServer,
  getStaffEvaluationServer,
  getTeamAnalyticsServer,
  listAnalyticsStaffProfilesServer,
  listCustomersServer,
} from './service';
import type {
  AgentAnalyticsInput,
  AnalyticsDashboardInput,
  AnalyticsExportTicketsInput,
  CustomerHistoryInput,
  CustomersListInput,
  DashboardExportTicketsInput,
  Evaluation360LookupInput,
  StaffEvaluationLookupInput,
  TeamAnalyticsInput,
} from './schemas';

export async function getAnalyticsDashboardAction(input: AnalyticsDashboardInput) {
  return getAnalyticsDashboardServer(input);
}

export async function exportDashboardTicketsAction(input: DashboardExportTicketsInput) {
  return exportDashboardTicketsServer(input);
}

export async function exportAnalyticsTicketsAction(input: AnalyticsExportTicketsInput) {
  return exportAnalyticsTicketsServer(input);
}

export async function listAnalyticsStaffProfilesAction() {
  return listAnalyticsStaffProfilesServer();
}

export async function getAgentAnalyticsAction(input: AgentAnalyticsInput) {
  return getAgentAnalyticsServer(input);
}

export async function getTeamAnalyticsAction(input: TeamAnalyticsInput) {
  return getTeamAnalyticsServer(input);
}

export async function getStaffEvaluationAction(input: StaffEvaluationLookupInput) {
  return getStaffEvaluationServer(input);
}

export async function getEvaluation360BundleAction(input: Evaluation360LookupInput) {
  return getEvaluation360BundleServer(input);
}

export async function listCustomersAction(input: CustomersListInput) {
  return listCustomersServer(input);
}

export async function getCustomerTicketHistoryAction(input: CustomerHistoryInput) {
  return getCustomerTicketHistoryServer(input);
}

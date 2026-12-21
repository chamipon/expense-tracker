export type CurrencyCode = "CAD" | "USD";

export type SplitMethod = "equal" | "percentage" | "custom" | "shares";

export interface ExpensePayment {
	userId: string;
	amountCents: number;
}

export interface ExpenseShare {
	percent?: number;
	userId: string;
	owedCents: number;
	paidCents: number;
	netCents: number;
}


export type BalanceAlert={id:string;debtor:string;amountCents:number;thresholdCents:number;at:string};
export interface Household {
	syncRevision?: number;
	categoryIcons?: import("@server/categoryIcons").CategoryChoice[];
 alerts?:{thresholdCents:number|null;events:BalanceAlert[];active:string[]};
	members?: { userId: string; percent: number }[];
	categories?: string[];
	_id: string;
	name: string;
}

export interface User {
	image?: string;
	_id: string;
	name: string;
}

export interface Schedule {
 _id:string;
 householdId:string;
 template:Expense;
 frequency:string;
 next:string;
 until:string;
 paused:boolean;
 version:number;
}
export interface Expense {
 scheduleId?:string;
	_id: string;
	householdId: string;
	description: string;
	kind?: "expense" | "settlement";
	notes?: string;
	category?: string;
	amountCents: number;
	currency: CurrencyCode;
	splitMethod: SplitMethod;
	payments: ExpensePayment[];
	shares: ExpenseShare[];
	tags?: string[];
	expenseDate: string;
	createdBy: string;
	version: number;
	isDeleted: boolean;
	deletedAt?: string;
	deletedBy?: string;
	createdAt: string;
	updatedAt: string;
}

export interface CreateExpenseInput {
	householdId: string;
	description: string;
	kind?: "expense" | "settlement";
	notes?: string;
	category?: string;
	amountCents: number;
	currency: CurrencyCode;
	splitMethod: SplitMethod;
	payments: ExpensePayment[];
	shares: ExpenseShare[];
	tags?: string[];
	expenseDate: string;
	createdBy: string;
}

export type UpdateExpenseInput = Omit<CreateExpenseInput, "createdBy"> & {
	version: number;
};

export interface HealthResponse {
	status: string;
}

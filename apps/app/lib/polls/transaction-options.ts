// Remote connection acquisition and several dependent writes can exceed Prisma's
// defaults. Keep the budget bounded; never do email or other network work here.
export const pollTransactionOptions = { maxWait: 10_000, timeout: 20_000 };

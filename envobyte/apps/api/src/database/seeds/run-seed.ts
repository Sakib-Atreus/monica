import 'reflect-metadata';

import { hash } from 'bcryptjs';

import { Account } from '../../accounts/entities/account.entity';
import { User } from '../../users/entities/user.entity';
import { Vault } from '../../vaults/entities/vault.entity';
import dataSource from '../data-source';

export const DEMO_EMAIL = 'demo@envobyte.test';
export const DEMO_PASSWORD = 'password';

/**
 * Creates the minimum an import needs: an account, a user to authenticate as,
 * and a vault for contacts to land in. Idempotent — re-running it is a no-op.
 */
export async function seed(): Promise<void> {
  const existing = await dataSource
    .getRepository(User)
    .findOne({ where: { email: DEMO_EMAIL } });

  if (existing) {
    console.log(`Seed user ${DEMO_EMAIL} already exists; nothing to do.`);
    return;
  }

  const account = await dataSource
    .getRepository(Account)
    .save({ name: 'Envobyte Demo Account' });

  await dataSource.getRepository(User).save({
    accountId: account.id,
    email: DEMO_EMAIL,
    password: await hash(DEMO_PASSWORD, 10),
    firstName: 'Demo',
    lastName: 'User',
    isAccountAdministrator: true,
  });

  await dataSource.getRepository(Vault).save({
    accountId: account.id,
    name: 'Personal',
    description: 'Default vault imported contacts land in.',
  });

  console.log(`Seeded account ${account.id}`);
  console.log(`Login with ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
}

if (require.main === module) {
  dataSource
    .initialize()
    .then(seed)
    .then(() => dataSource.destroy())
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
}

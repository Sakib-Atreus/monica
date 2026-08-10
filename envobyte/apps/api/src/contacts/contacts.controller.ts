import {
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  HttpCode,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { User } from '../users/entities/user.entity';
import { ContactsService } from './contacts.service';
import { CreateContactDto } from './dto/create-contact.dto';
import { Contact } from './entities/contact.entity';

function serialize(contact: Contact) {
  return {
    id: contact.id,
    vault_id: contact.vaultId,
    first_name: contact.firstName,
    last_name: contact.lastName,
    nickname: contact.nickname,
    email: contact.email,
    phone: contact.phone,
    job_position: contact.jobPosition,
    gender: contact.gender,
    birthdate: contact.birthdate,
    import_job_id: contact.importJobId,
    created_at: contact.createdAt?.toISOString() ?? null,
  };
}

/**
 * Exists mainly to make the point that the HTTP path and the import job share
 * one creation flow: both call `ContactsService.create()`.
 */
@ApiTags('Contacts')
@ApiBearerAuth('bearer')
@Controller('contacts')
@UseGuards(JwtAuthGuard)
export class ContactsController {
  constructor(private readonly contacts: ContactsService) {}

  @Get()
  @ApiOperation({ summary: 'List contacts in the account' })
  async index(
    @CurrentUser() user: User,
    @Query('limit', new DefaultValuePipe(50), ParseIntPipe) limit: number,
    @Query('offset', new DefaultValuePipe(0), ParseIntPipe) offset: number,
  ) {
    const { items, total } = await this.contacts.listForAccount(
      user,
      Math.min(limit, 100),
      offset,
    );

    return { total, items: items.map(serialize) };
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({
    summary: 'Create a single contact',
    description:
      'Calls the same ContactsService.create() the import job uses for every ' +
      'CSV row — the HTTP path and the queue share one creation flow.',
  })
  async store(@CurrentUser() user: User, @Body() dto: CreateContactDto) {
    const contact = await this.contacts.create(user, dto);
    return serialize(contact);
  }
}

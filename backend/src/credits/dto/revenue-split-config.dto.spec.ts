import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ReplaceSplitRecipientsDto } from './revenue-split-config.dto';

const errorsFor = async (recipients: object[]) => {
  const dto = plainToInstance(ReplaceSplitRecipientsDto, { recipients });
  const [error] = await validate(dto);
  return Object.keys(error?.constraints ?? {});
};
const recipient = (externalAddress: string) => ({
  label: 'r',
  basisPoints: 1,
  externalAddress,
});

describe('split recipients', () => {
  it('rejects more than 64', async () => {
    const many = Array.from({ length: 65 }, (_, i) => recipient(`G${i}`));

    expect(await errorsFor(many)).toContain('arrayMaxSize');
  });

  it('rejects duplicate addresses', async () => {
    expect(await errorsFor([recipient('GA'), recipient('GA')])).toContain(
      'uniqueRecipients',
    );
  });
});

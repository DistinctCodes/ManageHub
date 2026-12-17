import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequestUser } from '../auth/interfaces/authenticated-request.interface';
import { UserRole } from '../auth/enums/user-role.enum';
import { ReconciliationService } from './reconciliation.service';
import { RefundsService } from './refunds.service';
import { IdempotencyKey } from './idempotency-key.decorator';
import { AdminActionLogService } from '../admin-audit/admin-action-log.service';
import { AdminActionType } from '../admin-audit/admin-action-type.enum';
import { Payment } from './entities/payment.entity';
import { PaymentResponseDto } from './dto/payment-response.dto';
import { ListManualReviewQueryDto } from './dto/list-manual-review-query.dto';
import { ManualReviewPageResponseDto } from './dto/manual-review-page-response.dto';
import { ReconciliationMetricsResponseDto } from './dto/reconciliation-metrics-response.dto';
import { ReconciliationRunResponseDto } from './dto/reconciliation-run-response.dto';
import { ResolvePaymentManuallyDto } from './dto/resolve-payment-manually.dto';
import { VoidPaymentDto } from './dto/void-payment.dto';
import { CreateRefundDto } from './dto/create-refund.dto';
import {
  RefundResponseDto,
  RequestRefundResponseDto,
} from './dto/refund-response.dto';

async function toPaymentResponse(
  payment: Payment,
  refundsService: RefundsService,
): Promise<PaymentResponseDto> {
  const totals = await refundsService.getRefundedAmounts([payment.id]);
  return PaymentResponseDto.fromEntity(payment, totals.get(payment.id) ?? 0);
}

/**
 * Admin-only payment recovery/refund actions (issue #1572). Every mutating
 * action here requires a reason, which is logged (Payment#manualReviewReason
 * for the recovery actions) — bounded manual intervention, never a silent
 * bypass of the state machine.
 */
@ApiTags('payments-admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('payments/admin')
export class PaymentsAdminController {
  constructor(
    private readonly reconciliationService: ReconciliationService,
    private readonly refundsService: RefundsService,
    private readonly audit: AdminActionLogService,
  ) {}

  @Get('manual-review')
  @ApiOperation({
    summary: 'List payments awaiting manual review, oldest first (paginated)',
    description:
      'Returns one page of the MANUAL_REVIEW queue. `limit` is clamped to 1–100 and defaults to 25; `offset` defaults to 0. The response carries the full queue `total` so a client can page through it.',
  })
  @ApiResponse({ status: 200, type: ManualReviewPageResponseDto })
  async listManualReview(
    @Query() query: ListManualReviewQueryDto,
  ): Promise<ManualReviewPageResponseDto> {
    const { items, total } = await this.reconciliationService.listManualReview(
      query.limit,
      query.offset,
    );
    const refunded = await this.refundsService.getRefundedAmounts(
      items.map((payment) => payment.id),
    );
    return {
      items: items.map((payment) =>
        PaymentResponseDto.fromEntity(payment, refunded.get(payment.id) ?? 0),
      ),
      total,
    };
  }

  @Get('metrics')
  @ApiOperation({
    summary:
      'Reconciliation metrics — manual-review queue depth and alert status',
  })
  @ApiResponse({ status: 200, type: ReconciliationMetricsResponseDto })
  async getMetrics(): Promise<ReconciliationMetricsResponseDto> {
    return ReconciliationMetricsResponseDto.fromView(
      await this.reconciliationService.getMetrics(),
    );
  }

  @Get('reconciliation-runs')
  @ApiOperation({
    summary: 'List persisted reconciliation runs, newest first',
    description:
      'Returns the most recent reconciliation run records. The optional limit is clamped to 1–500 and defaults to 50.',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Number of runs to return (1–500, default 50)',
  })
  @ApiResponse({ status: 200, type: [ReconciliationRunResponseDto] })
  async listReconciliationRuns(
    @Query('limit') limit?: string,
  ): Promise<ReconciliationRunResponseDto[]> {
    const runs = await this.reconciliationService.listRecentRuns(limit ?? 50);
    return runs.map((run) => ReconciliationRunResponseDto.fromEntity(run));
  }

  @Post(':id/force-reconcile')
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiOperation({
    summary:
      'Immediately re-verify one payment against the provider, bypassing the due-schedule',
  })
  @ApiResponse({ status: 200, type: PaymentResponseDto })
  async forceReconcile(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() currentUser: RequestUser,
  ): Promise<PaymentResponseDto> {
    const payment = await this.reconciliationService.forceReconcileNow(id);
    await this.audit.record({ actorId: currentUser.id, action: AdminActionType.PAYMENT_FORCE_RECONCILE, targetType: 'Payment', targetId: id, detail: `status=${payment.status}` });
    return toPaymentResponse(payment, this.refundsService);
  }

  @Post(':id/resolve-manually')
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiOperation({
    summary:
      'Resolve a MANUAL_REVIEW payment by hand (reason required, audited)',
  })
  @ApiResponse({ status: 200, type: PaymentResponseDto })
  async resolveManually(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolvePaymentManuallyDto,
    @CurrentUser() currentUser: RequestUser,
  ): Promise<PaymentResponseDto> {
    const payment = await this.reconciliationService.resolveManually(
      id,
      dto.resolution,
      dto.reason,
    );
    await this.audit.record({
      actorId: currentUser.id,
      action: AdminActionType.PAYMENT_RESOLVE_MANUALLY,
      targetType: 'Payment',
      targetId: id,
      detail: `Resolution: ${dto.resolution} - ${dto.reason}`,
    });
    return toPaymentResponse(payment, this.refundsService);
  }

  @Post(':id/void')
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiOperation({
    summary:
      'Void a MANUAL_REVIEW payment without resolving it (reason required, audited)',
  })
  @ApiResponse({ status: 200, type: PaymentResponseDto })
  async void(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VoidPaymentDto,
    @CurrentUser() currentUser: RequestUser,
  ): Promise<PaymentResponseDto> {
    const payment = await this.reconciliationService.void(id, dto.reason);
    await this.audit.record({
      actorId: currentUser.id,
      action: AdminActionType.PAYMENT_VOID,
      targetType: 'Payment',
      targetId: id,
      detail: dto.reason,
    });
    return toPaymentResponse(payment, this.refundsService);
  }

  @Post(':id/refunds')
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiOperation({
    summary:
      'Issue a (partial) refund against a CONFIRMED/PARTIALLY_REFUNDED payment',
  })
  @ApiResponse({ status: 201, type: RequestRefundResponseDto })
  async requestRefund(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateRefundDto,
    @CurrentUser() currentUser: RequestUser,
    @IdempotencyKey() idempotencyKey: string,
  ): Promise<RequestRefundResponseDto> {
    const { payment, refund } = await this.refundsService.requestRefund(
      id,
      dto.amount,
      dto.reason,
      currentUser.id,
      idempotencyKey,
    );
    await this.audit.record({ actorId: currentUser.id, action: AdminActionType.PAYMENT_REFUND, targetType: 'Payment', targetId: id, detail: `amount=${dto.amount}; reason=${dto.reason}` });
    return {
      payment: await toPaymentResponse(payment, this.refundsService),
      refund: refund as unknown as RefundResponseDto,
    };
  }
}

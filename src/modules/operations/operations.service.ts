import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException
} from "@nestjs/common";
import {
  CustomerLedgerType,
  Machine,
  MachineConnectivityEvent,
  MachineLocationHistory,
  MachineLogType,
  MachineStateSnapshot,
  MerchantTxType,
  Prisma,
  RedeemTokenStatus,
  Role,
  UserStatus
} from "@prisma/client";
import { AuthService } from "@/modules/auth/auth.service";
import { MqttService } from "@/infra/mqtt/mqtt.service";
import { PrismaService } from "@/infra/prisma/prisma.service";
import { RedisService } from "@/infra/redis/redis.service";
import { ERROR_CODES } from "@/shared/constants";
import { sha256 } from "@/shared/hash.util";
import { hashPassword, validateStrongPassword } from "@/shared/password.util";
import {
  isPrismaKnownError,
  isUniqueConstraintErrorOn,
  withSerializableRetry
} from "@/shared/prisma-retry.util";

@Injectable()
export class OperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mqttService: MqttService,
    private readonly authService: AuthService,
    private readonly redis: RedisService
  ) {}

  async listMachines(status?: string, connectionState?: string, cursor?: string, limit = 20) {
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const items = await this.prisma.machine.findMany({
      where: {
        ...(status ? { status: status as "online" | "offline" | "maintenance" } : {}),
        ...(connectionState
          ? { connectionState: connectionState as "online" | "degraded" | "offline" | "unknown" }
          : {})
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: safeLimit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      include: {
        stateSnapshot: true,
        locationHistory: {
          orderBy: { eventTs: "desc" },
          take: 1
        },
        assignments: {
          where: { unassignedAt: null },
          orderBy: { assignedAt: "desc" },
          take: 1,
          include: {
            salesUser: true
          }
        },
        merchantAssignments: {
          where: { unassignedAt: null },
          orderBy: { assignedAt: "desc" },
          take: 1,
          include: {
            merchant: {
              include: {
                user: true
              }
            }
          }
        }
      }
    });
    const hasMore = items.length > safeLimit;
    const page = items.slice(0, safeLimit);
    return {
      items: page.map((row) =>
        this.toMachineSummary(
          row,
          row.stateSnapshot,
          row.locationHistory.length > 0 ? row.locationHistory[0] : null,
          row.assignments.length > 0 ? row.assignments[0] : null,
          row.merchantAssignments.length > 0 ? row.merchantAssignments[0] : null
        )
      ),
      next_cursor: hasMore ? items[safeLimit].id : null
    };
  }

  async getMachine(machineId: string, user: { sub: string; role: Role }) {
    if (user.role === Role.sales) {
      await this.requireMachineAssignment(machineId, user.sub);
    }
    const machine = await this.prisma.machine.findUnique({
      where: { id: machineId },
      include: {
        stateSnapshot: true,
        locationHistory: {
          orderBy: { eventTs: "desc" },
          take: 1
        }
      }
    });
    if (!machine) {
      throw new NotFoundException("Machine not found");
    }
    const lastEvents = await this.prisma.machineTelemetryEvent.findMany({
      where: { machineId },
      orderBy: { eventTs: "desc" },
      take: 20
    });
    const activeSalesAssignment = await this.prisma.machineSalesAssignment.findFirst({
      where: {
        machineId,
        unassignedAt: null
      },
      include: {
        salesUser: true
      }
    });
    const activeMerchantAssignment = await this.prisma.machineMerchantAssignment.findFirst({
      where: {
        machineId,
        unassignedAt: null
      },
      include: {
        merchant: {
          include: {
            user: true
          }
        }
      }
    });
    const lastLocation = machine.locationHistory.length > 0 ? machine.locationHistory[0] : null;
    return {
      machine: this.toMachineDetails(machine),
      snapshot: this.toSnapshot(machine.stateSnapshot),
      last_location: this.toLocation(lastLocation),
      last_events: lastEvents.map((event) => this.toMachineEvent(event)),
      active_sales_assignment: activeSalesAssignment
        ? {
            sales_user_id: activeSalesAssignment.salesUserId,
            sales_display_name: activeSalesAssignment.salesUser.displayName,
            sales_email: activeSalesAssignment.salesUser.email,
            sales_phone_e164: activeSalesAssignment.salesUser.phoneE164,
            assigned_at: activeSalesAssignment.assignedAt.toISOString(),
            assigned_by_user_id: activeSalesAssignment.assignedByUserId
          }
        : null,
      active_merchant_assignment: this.toActiveMerchantAssignment(activeMerchantAssignment)
    };
  }

  async createMachine(input: {
    machine_code: string;
    mqtt_client_id: string;
    capacity: number;
    firmware_version?: string;
    hardware_model?: string;
    board_variant?: string;
    heartbeat_interval_sec?: number;
  }) {
    const machine = await this.prisma.machine.create({
      data: {
        machineCode: input.machine_code,
        mqttClientId: input.mqtt_client_id,
        capacity: input.capacity,
        stockCurrent: input.capacity,
        firmwareVersion: input.firmware_version ?? null,
        hardwareModel: input.hardware_model ?? null,
        boardVariant: input.board_variant ?? null,
        heartbeatIntervalSec: input.heartbeat_interval_sec ?? 300
      }
    });
    return this.toMachineDetails(machine);
  }

  async updateMachine(machineId: string, input: {
    status?: string;
    capacity?: number;
    stock_current?: number;
    connection_state?: string;
    heartbeat_interval_sec?: number;
  }) {
    const machine = await this.prisma.machine.findUnique({
      where: { id: machineId }
    });
    if (!machine) {
      throw new NotFoundException("Machine not found");
    }
    const nextCapacity = input.capacity ?? machine.capacity;
    const nextStock = input.stock_current ?? machine.stockCurrent;
    if (nextStock > nextCapacity) {
      throw new BadRequestException("stock_current cannot exceed capacity");
    }
    const updated = await this.prisma.machine.update({
      where: { id: machineId },
      data: {
        status: input.status as "online" | "offline" | "maintenance" | undefined,
        connectionState: input.connection_state as
          | "online"
          | "degraded"
          | "offline"
          | "unknown"
          | undefined,
        capacity: input.capacity,
        stockCurrent: input.stock_current,
        heartbeatIntervalSec: input.heartbeat_interval_sec
      }
    });
    return this.toMachineDetails(updated);
  }

  async assignMachine(machineId: string, salesUserId: string, actorUserId: string) {
    const salesUser = await this.prisma.user.findUnique({
      where: { id: salesUserId }
    });
    if (!salesUser || salesUser.role !== Role.sales) {
      throw new BadRequestException("Target user is not sales");
    }

    await this.prisma.machineSalesAssignment.updateMany({
      where: {
        machineId,
        unassignedAt: null
      },
      data: {
        unassignedAt: new Date()
      }
    });

    return this.prisma.machineSalesAssignment.create({
      data: {
        machineId,
        salesUserId,
        assignedByUserId: actorUserId
      }
    });
  }

  async unassignMachine(machineId: string, salesUserId: string) {
    await this.prisma.machineSalesAssignment.updateMany({
      where: {
        machineId,
        salesUserId,
        unassignedAt: null
      },
      data: {
        unassignedAt: new Date()
      }
    });
    return { success: true };
  }

  async assignMerchantToMachine(machineId: string, merchantId: string, actorUserId: string) {
    const [machine, merchant] = await Promise.all([
      this.prisma.machine.findUnique({
        where: { id: machineId },
        select: { id: true }
      }),
      this.prisma.merchant.findUnique({
        where: { id: merchantId },
        include: { user: true }
      })
    ]);
    if (!machine) {
      throw new NotFoundException("Machine not found");
    }
    if (!merchant || merchant.user.role !== Role.merchant) {
      throw new BadRequestException("Merchant not found");
    }

    const now = new Date();
    const activeAssignment = await this.prisma.$transaction(async (tx) => {
      await tx.machineMerchantAssignment.updateMany({
        where: {
          machineId,
          unassignedAt: null
        },
        data: {
          unassignedAt: now
        }
      });
      await tx.machineMerchantAssignment.updateMany({
        where: {
          merchantId,
          unassignedAt: null
        },
        data: {
          unassignedAt: now
        }
      });
      return tx.machineMerchantAssignment.create({
        data: {
          machineId,
          merchantId,
          assignedByUserId: actorUserId
        },
        include: {
          merchant: {
            include: {
              user: true
            }
          }
        }
      });
    });

    return {
      success: true,
      active_merchant_assignment: this.toActiveMerchantAssignment(activeAssignment)
    };
  }

  async unassignMerchantFromMachine(machineId: string) {
    const machine = await this.prisma.machine.findUnique({
      where: { id: machineId },
      select: { id: true }
    });
    if (!machine) {
      throw new NotFoundException("Machine not found");
    }

    const now = new Date();
    let disabledUserId: string | null = null;
    await this.prisma.$transaction(async (tx) => {
      const active = await tx.machineMerchantAssignment.findFirst({
        where: {
          machineId,
          unassignedAt: null
        },
        include: {
          merchant: {
            select: {
              id: true,
              userId: true
            }
          }
        }
      });
      if (!active) {
        return;
      }

      await tx.machineMerchantAssignment.updateMany({
        where: {
          machineId,
          unassignedAt: null
        },
        data: {
          unassignedAt: now
        }
      });

      await tx.merchant.update({
        where: { id: active.merchant.id },
        data: { status: UserStatus.disabled }
      });
      await tx.user.update({
        where: { id: active.merchant.userId },
        data: { status: UserStatus.disabled }
      });
      disabledUserId = active.merchant.userId;
    });
    if (disabledUserId) {
      await this.invalidateOpsPolicyCache(disabledUserId);
    }
    return { success: true };
  }

  async listSalesUsers() {
    const users = await this.prisma.user.findMany({
      where: { role: Role.sales },
      orderBy: { createdAt: "desc" }
    });
    return users.map((user) => this.toOpsUserSummary(user));
  }

  async createSalesUser(input: {
    email: string;
    phone_e164: string;
    display_name: string;
    temp_password: string;
  }) {
    const email = this.normalizeOpsEmail(input.email);
    await this.assertUniqueOpsIdentity({
      email,
      phone_e164: input.phone_e164
    });
    validateStrongPassword(input.temp_password);
    const passwordHash = await hashPassword(input.temp_password);

    const created = await this.prisma.user.create({
      data: {
        email,
        phoneE164: input.phone_e164,
        passwordHash,
        mustChangePassword: true,
        displayName: input.display_name,
        role: Role.sales,
        status: UserStatus.active
      }
    });
    return this.toOpsUserSummary(created);
  }

  async updateSalesUser(userId: string, input: {
    email?: string;
    phone_e164?: string;
    display_name?: string;
    status?: "active" | "disabled";
  }) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId }
    });
    if (!user || user.role !== Role.sales) {
      throw new NotFoundException("Sales user not found");
    }

    const nextEmail =
      input.email !== undefined ? this.normalizeOpsEmail(input.email) : undefined;
    await this.assertUniqueOpsIdentity({
      email: nextEmail,
      phone_e164: input.phone_e164,
      exclude_user_id: userId
    });

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        email: nextEmail,
        phoneE164: input.phone_e164,
        displayName: input.display_name,
        status: input.status as UserStatus | undefined
      }
    });
    await this.invalidateOpsPolicyCache(userId);
    return this.toOpsUserSummary(updated);
  }

  async listMerchants() {
    const merchants = await this.prisma.merchant.findMany({
      include: { user: true },
      orderBy: { createdAt: "desc" }
    });
    return merchants.map((merchant) => this.toMerchantSummary(merchant));
  }

  async createMerchant(
    input: {
      email: string;
      phone_e164: string;
      display_name: string;
      branch_name: string;
      branch_code: string;
      address_text: string;
      temp_password: string;
      machine_id: string;
    },
    actorUserId: string
  ) {
    const email = this.normalizeOpsEmail(input.email);
    await this.assertUniqueOpsIdentity({
      email,
      phone_e164: input.phone_e164
    });
    validateStrongPassword(input.temp_password);
    const passwordHash = await hashPassword(input.temp_password);

    const created = await this.prisma.$transaction(async (tx) => {
      const machine = await tx.machine.findUnique({
        where: { id: input.machine_id },
        select: { id: true }
      });
      if (!machine) {
        throw new NotFoundException("Machine not found");
      }

      const now = new Date();
      await tx.machineMerchantAssignment.updateMany({
        where: {
          machineId: input.machine_id,
          unassignedAt: null
        },
        data: {
          unassignedAt: now
        }
      });

      const user = await tx.user.create({
        data: {
          email,
          phoneE164: input.phone_e164,
          passwordHash,
          mustChangePassword: true,
          displayName: input.display_name,
          role: Role.merchant,
          status: UserStatus.active
        }
      });
      const merchant = await tx.merchant.create({
        data: {
          userId: user.id,
          branchName: input.branch_name,
          branchCode: input.branch_code,
          addressText: input.address_text
        },
        include: { user: true }
      });

      const assignment = await tx.machineMerchantAssignment.create({
        data: {
          machineId: input.machine_id,
          merchantId: merchant.id,
          assignedByUserId: actorUserId
        },
        include: {
          merchant: {
            include: {
              user: true
            }
          }
        }
      });

      return {
        merchant,
        assignment
      };
    });
    return {
      ...this.toMerchantSummary(created.merchant),
      active_merchant_assignment: this.toActiveMerchantAssignment(created.assignment)
    };
  }

  async updateMerchant(merchantId: string, input: {
    email?: string;
    phone_e164?: string;
    display_name?: string;
    branch_name?: string;
    address_text?: string;
    status?: "active" | "disabled";
  }) {
    const merchant = await this.prisma.merchant.findUnique({
      where: { id: merchantId }
    });
    if (!merchant) {
      throw new NotFoundException("Merchant not found");
    }

    const nextEmail =
      input.email !== undefined ? this.normalizeOpsEmail(input.email) : undefined;

    await this.assertUniqueOpsIdentity({
      email: nextEmail,
      phone_e164: input.phone_e164,
      exclude_user_id: merchant.userId
    });

    if (input.status === "active") {
      const activeAssignment = await this.prisma.machineMerchantAssignment.findFirst({
        where: {
          merchantId,
          unassignedAt: null
        },
        select: { id: true }
      });
      if (!activeAssignment) {
        throw new BadRequestException(
          "Merchant must be assigned to a machine before activating the account"
        );
      }
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: merchant.userId },
        data: {
          email: nextEmail,
          phoneE164: input.phone_e164,
          displayName: input.display_name,
          status: input.status as UserStatus | undefined
        }
      });

      return tx.merchant.update({
        where: { id: merchantId },
        data: {
          branchName: input.branch_name,
          addressText: input.address_text,
          status: input.status as UserStatus | undefined
        },
        include: {
          user: true
        }
      });
    });

    await this.invalidateOpsPolicyCache(merchant.userId);
    return this.toMerchantSummary(updated);
  }

  async topupMerchant(
    merchantId: string,
    payload: { amount_minor: number; reason: string; idempotency_key: string },
    actorUserId: string
  ) {
    const existing = await this.prisma.merchantBalanceLedger.findFirst({
      where: {
        merchantId,
        refType: "topup",
        refId: payload.idempotency_key
      }
    });
    if (existing) {
      return {
        merchant_balance: existing.balanceAfterMinor,
        topup_tx_id: existing.id
      };
    }

    return this.prisma.$transaction(
      async (tx) => {
        const merchant = await tx.merchant.findUnique({
          where: { id: merchantId }
        });
        if (!merchant) {
          throw new NotFoundException("Merchant not found");
        }
        const updated = await tx.merchant.update({
          where: { id: merchantId },
          data: {
            balanceMinor: {
              increment: payload.amount_minor
            }
          }
        });
        const ledger = await tx.merchantBalanceLedger.create({
          data: {
            merchantId,
            txType: MerchantTxType.TOPUP,
            amountDeltaMinor: payload.amount_minor,
            balanceAfterMinor: updated.balanceMinor,
            refType: "topup",
            refId: payload.idempotency_key,
            actorUserId
          }
        });
        await tx.auditLog.create({
          data: {
            actorUserId,
            action: "merchant.topup",
            targetType: "merchant",
            targetId: merchantId,
            metadata: {
              amount_minor: payload.amount_minor,
              reason: payload.reason,
              idempotency_key: payload.idempotency_key
            }
          }
        });
        return {
          merchant_balance: updated.balanceMinor,
          topup_tx_id: ledger.id
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable
      }
    );
  }

  async listWrapperBatches(cursor?: string, limit = 20) {
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const rows = await this.prisma.wrapperCodeBatch.findMany({
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: safeLimit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      include: {
        _count: {
          select: {
            codes: true
          }
        },
        createdByUser: {
          select: {
            id: true,
            email: true,
            displayName: true
          }
        }
      }
    });

    const hasMore = rows.length > safeLimit;
    return {
      items: rows.slice(0, safeLimit).map((row) => ({
        id: row.id,
        batch_name: row.batchName,
        notes: row.notes,
        created_at: row.createdAt.toISOString(),
        created_by_user_id: row.createdByUserId,
        created_by_user_email: row.createdByUser.email,
        created_by_user_display_name: row.createdByUser.displayName,
        wrapper_codes_count: row._count.codes
      })),
      next_cursor: hasMore ? rows[safeLimit].id : null
    };
  }

  async listWrapperBatchCodes(batchId: string, cursor?: string, limit = 100) {
    const batch = await this.prisma.wrapperCodeBatch.findUnique({
      where: { id: batchId },
      include: {
        _count: {
          select: {
            codes: true
          }
        }
      }
    });
    if (!batch) {
      throw new NotFoundException("Wrapper batch not found");
    }

    const safeLimit = Math.min(Math.max(limit, 1), 500);
    const codes = await this.prisma.wrapperCode.findMany({
      where: { batchId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: safeLimit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {})
    });
    const hasMore = codes.length > safeLimit;

    return {
      batch: {
        id: batch.id,
        batch_name: batch.batchName,
        notes: batch.notes,
        created_at: batch.createdAt.toISOString(),
        total_codes: batch._count.codes
      },
      items: codes.slice(0, safeLimit).map((code) => ({
        id: code.id,
        code_hash: code.codeHash,
        fallback_code_hash: code.fallbackCodeHash,
        status: code.status,
        redeemed_by_customer_id: code.redeemedByCustomerId,
        redeemed_at: code.redeemedAt?.toISOString() ?? null,
        created_at: code.createdAt.toISOString()
      })),
      next_cursor: hasMore ? codes[safeLimit].id : null
    };
  }

  async createWrapperBatch(
    actorUserId: string,
    input: {
      batch_name: string;
      notes?: string;
      wrapper_codes: string[];
    }
  ) {
    const normalizedCodes = this.normalizeWrapperCodes(input.wrapper_codes);
    const hashedCodes = normalizedCodes.map((rawCode) => sha256(rawCode));

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const batch = await tx.wrapperCodeBatch.create({
          data: {
            batchName: input.batch_name.trim(),
            notes: input.notes?.trim() ?? null,
            createdByUserId: actorUserId
          }
        });

        const created = await tx.wrapperCode.createMany({
          data: hashedCodes.map((codeHash) => ({
            batchId: batch.id,
            codeHash
          }))
        });

        return {
          batch,
          inserted: created.count
        };
      });

      return {
        batch_id: result.batch.id,
        batch_name: result.batch.batchName,
        inserted_codes_count: result.inserted,
        created_at: result.batch.createdAt.toISOString()
      };
    } catch (error) {
      if (isPrismaKnownError(error, "P2002")) {
        throw new BadRequestException({
          code: ERROR_CODES.validation,
          message: "Batch name or wrapper codes contain duplicates"
        });
      }
      throw error;
    }
  }

  async listRewards() {
    return this.prisma.reward.findMany({
      orderBy: { createdAt: "desc" }
    });
  }

  async createReward(
    actorUserId: string,
    input: {
      name: string;
      description?: string;
      points_cost: number;
      merchant_cost_minor: number;
      active: boolean;
    }
  ) {
    return this.prisma.reward.create({
      data: {
        name: input.name,
        description: input.description ?? null,
        pointsCost: input.points_cost,
        merchantCostMinor: input.merchant_cost_minor,
        active: input.active,
        createdByUserId: actorUserId,
        updatedByUserId: actorUserId
      }
    });
  }

  async updateReward(
    rewardId: string,
    actorUserId: string,
    input: {
      name?: string;
      description?: string;
      points_cost?: number;
      merchant_cost_minor?: number;
      active?: boolean;
    }
  ) {
    return this.prisma.reward.update({
      where: { id: rewardId },
      data: {
        name: input.name,
        description: input.description,
        pointsCost: input.points_cost,
        merchantCostMinor: input.merchant_cost_minor,
        active: input.active,
        updatedByUserId: actorUserId
      }
    });
  }

  async listAuditTransactions(type?: string, cursor?: string, limit = 20) {
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const rows = await this.prisma.merchantBalanceLedger.findMany({
      where: type
        ? {
            txType: type as MerchantTxType
          }
        : undefined,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: safeLimit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {})
    });
    const hasMore = rows.length > safeLimit;
    return {
      items: rows.slice(0, safeLimit),
      next_cursor: hasMore ? rows[safeLimit].id : null
    };
  }

  async listMachineEvents(machineId?: string, cursor?: bigint, limit = 20) {
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const rows = await this.prisma.machineTelemetryEvent.findMany({
      where: machineId ? { machineId } : undefined,
      orderBy: [{ eventTs: "desc" }, { id: "desc" }],
      take: safeLimit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {})
    });
    const hasMore = rows.length > safeLimit;
    return {
      items: rows.slice(0, safeLimit).map((event) => this.toMachineEvent(event)),
      next_cursor: hasMore ? String(rows[safeLimit].id) : null
    };
  }

  async listMachineConnectivity(
    machineId: string,
    user: { sub: string; role: Role },
    cursor?: bigint,
    limit = 50
  ) {
    if (user.role === Role.sales) {
      await this.requireMachineAssignment(machineId, user.sub);
    }

    const safeLimit = Math.min(Math.max(limit, 1), 200);
    const rows = await this.prisma.machineConnectivityEvent.findMany({
      where: { machineId },
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
      take: safeLimit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {})
    });

    const hasMore = rows.length > safeLimit;
    return {
      items: rows.slice(0, safeLimit).map((row) => this.toConnectivityEvent(row)),
      next_cursor: hasMore ? String(rows[safeLimit].id) : null
    };
  }

  async listMachineLocations(
    machineId: string,
    user: { sub: string; role: Role },
    from?: string,
    to?: string,
    limit = 100
  ) {
    if (user.role === Role.sales) {
      await this.requireMachineAssignment(machineId, user.sub);
    }

    const safeLimit = Math.min(Math.max(limit, 1), 500);
    const where: Prisma.MachineLocationHistoryWhereInput = {
      machineId,
      ...(from || to
        ? {
            eventTs: {
              ...(from ? { gte: new Date(from) } : {}),
              ...(to ? { lte: new Date(to) } : {})
            }
          }
        : {})
    };

    const rows = await this.prisma.machineLocationHistory.findMany({
      where,
      orderBy: { eventTs: "desc" },
      take: safeLimit
    });

    return {
      items: rows.map((row) => this.toLocation(row))
    };
  }

  async queueMachineCommand(
    machineId: string,
    actorUserId: string,
    payload: { cmd_type: string; params: Record<string, unknown>; expires_in_sec: number }
  ) {
    const command = await this.prisma.machineCommand.create({
      data: {
        machineId,
        issuedByUserId: actorUserId,
        cmdType: payload.cmd_type,
        payload: payload.params as Prisma.InputJsonValue,
        expiresAt: new Date(Date.now() + payload.expires_in_sec * 1000)
      }
    });
    try {
      await this.mqttService.publishCommand(machineId, {
        schema_ver: "v2",
        cmd_id: command.id,
        cmd_type: payload.cmd_type,
        issued_at: command.issuedAt.toISOString(),
        expires_at: command.expiresAt.toISOString(),
        params: payload.params
      });
    } catch {
      await this.prisma.machineCommand.update({
        where: { id: command.id },
        data: { status: "FAILED" }
      });
      throw new BadRequestException("Unable to publish MQTT command");
    }
    return {
      command_id: command.id,
      status: "QUEUED"
    };
  }

  async getMachineCommand(
    machineId: string,
    commandId: string,
    user: { sub: string; role: Role }
  ) {
    if (user.role === Role.sales) {
      await this.requireMachineAssignment(machineId, user.sub);
    }

    const command = await this.prisma.machineCommand.findFirst({
      where: {
        id: commandId,
        machineId
      }
    });
    if (!command) {
      throw new NotFoundException("Machine command not found");
    }

    return {
      command_id: command.id,
      machine_id: command.machineId,
      cmd_type: command.cmdType,
      params: command.payload,
      status: command.status,
      ack_status: command.ackStatus,
      ack_payload: command.ackPayload,
      issued_at: command.issuedAt.toISOString(),
      expires_at: command.expiresAt.toISOString(),
      acked_at: command.ackedAt?.toISOString() ?? null
    };
  }

  async listSalesMachines(salesUserId: string) {
    const assignments = await this.prisma.machineSalesAssignment.findMany({
      where: {
        salesUserId,
        unassignedAt: null
      },
      include: {
        machine: {
          include: {
            stateSnapshot: true,
            locationHistory: {
              orderBy: { eventTs: "desc" },
              take: 1
            },
            merchantAssignments: {
              where: { unassignedAt: null },
              orderBy: { assignedAt: "desc" },
              take: 1,
              include: {
                merchant: {
                  include: {
                    user: true
                  }
                }
              }
            }
          }
        }
      },
      orderBy: {
        assignedAt: "desc"
      }
    });
    return {
      items: assignments.map((item) =>
        this.toMachineSummary(
          item.machine,
          item.machine.stateSnapshot,
          item.machine.locationHistory.length > 0 ? item.machine.locationHistory[0] : null,
          null,
          item.machine.merchantAssignments.length > 0 ? item.machine.merchantAssignments[0] : null
        )
      )
    };
  }

  async getSalesMachine(machineId: string, salesUserId: string) {
    await this.requireMachineAssignment(machineId, salesUserId);
    const machine = await this.prisma.machine.findUnique({
      where: { id: machineId },
      include: {
        stateSnapshot: true,
        locationHistory: {
          orderBy: { eventTs: "desc" },
          take: 1
        }
      }
    });
    if (!machine) {
      throw new NotFoundException("Machine not found");
    }
    return {
      machine: this.toMachineDetails(machine),
      snapshot: this.toSnapshot(machine.stateSnapshot),
      last_location: this.toLocation(machine.locationHistory.length > 0 ? machine.locationHistory[0] : null)
    };
  }

  async createSalesServiceLog(machineId: string, salesUserId: string, note: string) {
    await this.requireMachineAssignment(machineId, salesUserId);
    const log = await this.prisma.machineServiceLog.create({
      data: {
        machineId,
        salesUserId,
        logType: MachineLogType.SERVICE,
        note
      }
    });
    return { log_id: log.id };
  }

  async createSalesRefillLog(
    machineId: string,
    salesUserId: string,
    payload: { stock_after: number; note?: string }
  ) {
    await this.requireMachineAssignment(machineId, salesUserId);
    const command = await this.queueMachineCommand(machineId, salesUserId, {
      cmd_type: "REFILL_SET",
      params: {
        stock_current: payload.stock_after,
        reset_session_counter: true,
        note: payload.note ?? null,
        source: "sales_refill"
      },
      expires_in_sec: 300
    });
    return {
      command_id: command.command_id,
      status: command.status,
      stock_after: payload.stock_after
    };
  }

  async getMerchantBalance(userId: string) {
    const merchant = await this.prisma.merchant.findUnique({
      where: { userId }
    });
    if (!merchant) {
      throw new NotFoundException("Merchant profile not found");
    }
    return {
      merchant_id: merchant.id,
      branch_name: merchant.branchName,
      balance_minor: merchant.balanceMinor
    };
  }

  async previewMerchantRedemption(userId: string, redeemToken: string) {
    const merchant = await this.prisma.merchant.findUnique({
      where: { userId }
    });
    if (!merchant) {
      throw new NotFoundException("Merchant profile not found");
    }
    const token = await this.getTokenByRaw(redeemToken);
    return {
      token_status: token.status,
      reward_name: token.reward.name,
      merchant_cost_minor: token.merchantCostSnapshotMinor,
      customer_alias: token.customer.phoneE164.slice(-4).padStart(token.customer.phoneE164.length, "*"),
      merchant_balance_minor: merchant.balanceMinor
    };
  }

  async confirmMerchantRedemption(
    user: { sub: string; role: Role },
    payload: { redeem_token: string; idempotency_key: string }
  ) {
    const merchant = await this.prisma.merchant.findUnique({
      where: { userId: user.sub }
    });
    if (!merchant) {
      throw new NotFoundException("Merchant profile not found");
    }
    if (merchant.status !== UserStatus.active) {
      throw new ForbiddenException({
        code: ERROR_CODES.forbidden,
        message: "Merchant account is disabled"
      });
    }

    const existing = await this.prisma.redemption.findFirst({
      where: {
        merchantId: merchant.id,
        idempotencyKey: payload.idempotency_key
      }
    });
    if (existing) {
      const merchantNow = await this.prisma.merchant.findUniqueOrThrow({
        where: { id: merchant.id }
      });
      return {
        redemption_id: existing.id,
        merchant_balance_after: merchantNow.balanceMinor,
        points_debited: existing.pointsDebited
      };
    }

    try {
      return await withSerializableRetry(() =>
        this.prisma.$transaction(
          async (tx) => {
            const tokenHash = sha256(payload.redeem_token.trim());
            const token = await tx.customerRedeemToken.findUnique({
              where: { tokenHash },
              include: {
                reward: true
              }
            });
            if (!token) {
              throw new BadRequestException({
                code: ERROR_CODES.tokenInvalid,
                message: "Invalid token"
              });
            }

            if (token.status === RedeemTokenStatus.USED) {
              throw new BadRequestException({
                code: ERROR_CODES.tokenAlreadyUsed,
                message: "Token already used"
              });
            }
            if (token.status !== RedeemTokenStatus.ACTIVE) {
              throw new BadRequestException({
                code: ERROR_CODES.tokenInvalid,
                message: "Token is not active"
              });
            }
            if (token.expiresAt.getTime() <= Date.now()) {
              await tx.customerRedeemToken.updateMany({
                where: {
                  id: token.id,
                  status: RedeemTokenStatus.ACTIVE
                },
                data: { status: RedeemTokenStatus.EXPIRED }
              });
              throw new BadRequestException({
                code: ERROR_CODES.tokenExpired,
                message: "Token expired"
              });
            }

            const tokenConsume = await tx.customerRedeemToken.updateMany({
              where: {
                id: token.id,
                status: RedeemTokenStatus.ACTIVE,
                usedAt: null,
                expiresAt: {
                  gt: new Date()
                }
              },
              data: {
                status: RedeemTokenStatus.USED,
                usedAt: new Date(),
                usedByMerchantId: user.sub
              }
            });
            if (tokenConsume.count !== 1) {
              const latestToken = await tx.customerRedeemToken.findUnique({
                where: { id: token.id },
                select: {
                  status: true,
                  expiresAt: true
                }
              });
              if (
                latestToken?.status === RedeemTokenStatus.EXPIRED ||
                (latestToken?.status === RedeemTokenStatus.ACTIVE &&
                  latestToken.expiresAt.getTime() <= Date.now())
              ) {
                throw new BadRequestException({
                  code: ERROR_CODES.tokenExpired,
                  message: "Token expired"
                });
              }
              throw new BadRequestException({
                code: ERROR_CODES.tokenAlreadyUsed,
                message: "Token already used"
              });
            }

            const walletUpdate = await tx.customerWallet.updateMany({
              where: {
                customerId: token.customerId,
                pointsBalance: {
                  gte: token.pointsCostSnapshot
                }
              },
              data: {
                pointsBalance: {
                  decrement: token.pointsCostSnapshot
                }
              }
            });
            if (walletUpdate.count !== 1) {
              throw new BadRequestException({
                code: ERROR_CODES.customerPointsInsufficient,
                message: "Customer points insufficient"
              });
            }

            const merchantUpdate = await tx.merchant.updateMany({
              where: {
                id: merchant.id,
                balanceMinor: {
                  gte: token.merchantCostSnapshotMinor
                }
              },
              data: {
                balanceMinor: {
                  decrement: token.merchantCostSnapshotMinor
                }
              }
            });
            if (merchantUpdate.count !== 1) {
              throw new BadRequestException({
                code: ERROR_CODES.merchantBalanceInsufficient,
                message: "Merchant balance insufficient"
              });
            }

            const updatedWallet = await tx.customerWallet.findUniqueOrThrow({
              where: { customerId: token.customerId }
            });
            const updatedMerchant = await tx.merchant.findUniqueOrThrow({
              where: { id: merchant.id }
            });

            await tx.customerWalletLedger.create({
              data: {
                customerId: token.customerId,
                txType: CustomerLedgerType.REDEEM_DEBIT,
                pointsDelta: -token.pointsCostSnapshot,
                playsDelta: 0,
                refType: "redeem_token",
                refId: token.id,
                idempotencyKey: `redeem:${token.id}`
              }
            });
            await tx.merchantBalanceLedger.create({
              data: {
                merchantId: merchant.id,
                txType: MerchantTxType.REDEMPTION_DEBIT,
                amountDeltaMinor: -token.merchantCostSnapshotMinor,
                balanceAfterMinor: updatedMerchant.balanceMinor,
                refType: "redeem_token",
                refId: token.id,
                actorUserId: user.sub
              }
            });

            const redemption = await tx.redemption.create({
              data: {
                redeemTokenId: token.id,
                customerId: token.customerId,
                merchantId: merchant.id,
                rewardId: token.rewardId,
                pointsDebited: token.pointsCostSnapshot,
                merchantCostDebitedMinor: token.merchantCostSnapshotMinor,
                confirmedByUserId: user.sub,
                idempotencyKey: payload.idempotency_key
              }
            });

            await tx.auditLog.create({
              data: {
                actorUserId: user.sub,
                action: "merchant.redeem.confirm",
                targetType: "redeem_token",
                targetId: token.id,
                metadata: {
                  redemption_id: redemption.id,
                  customer_wallet_after: updatedWallet.pointsBalance,
                  merchant_balance_after: updatedMerchant.balanceMinor
                }
              }
            });

            return {
              redemption_id: redemption.id,
              merchant_balance_after: updatedMerchant.balanceMinor,
              points_debited: token.pointsCostSnapshot
            };
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable
          }
        )
      );
    } catch (error) {
      if (isUniqueConstraintErrorOn(error, ["redeem_token_id"])) {
        throw new BadRequestException({
          code: ERROR_CODES.tokenAlreadyUsed,
          message: "Token already used"
        });
      }
      if (isUniqueConstraintErrorOn(error, ["merchant_id", "idempotency_key"])) {
        const retryExisting = await this.prisma.redemption.findFirst({
          where: {
            merchantId: merchant.id,
            idempotencyKey: payload.idempotency_key
          }
        });
        if (retryExisting) {
          const merchantNow = await this.prisma.merchant.findUniqueOrThrow({
            where: { id: merchant.id }
          });
          return {
            redemption_id: retryExisting.id,
            merchant_balance_after: merchantNow.balanceMinor,
            points_debited: retryExisting.pointsDebited
          };
        }
      }
      throw error;
    }
  }

  issueOpsWsToken(userId: string, role: Role) {
    return {
      ws_token: this.authService.generateShortWsToken(userId, role),
      expires_in_sec: 120
    };
  }

  private toMachineSummary(
    machine: Machine,
    snapshot: MachineStateSnapshot | null,
    lastLocation: MachineLocationHistory | null,
    activeAssignment: {
      salesUserId: string;
      assignedAt: Date;
      salesUser: {
        displayName: string | null;
        email: string | null;
        phoneE164: string;
      };
    } | null,
    activeMerchantAssignment: {
      merchantId: string;
      assignedAt: Date;
      merchant: {
        branchName: string;
        addressText: string | null;
        user: {
          displayName: string | null;
          phoneE164: string;
        };
      };
    } | null
  ) {
    return {
      id: machine.id,
      machine_code: machine.machineCode,
      mqtt_client_id: machine.mqttClientId,
      status: machine.status,
      connection_state: machine.connectionState,
      capacity: machine.capacity,
      stock_current: machine.stockCurrent,
      battery_mv: machine.batteryMv,
      battery_pct: machine.batteryPct,
      firmware_version: machine.firmwareVersion,
      hardware_model: machine.hardwareModel,
      board_variant: machine.boardVariant,
      heartbeat_interval_sec: machine.heartbeatIntervalSec,
      last_seen_at: machine.lastSeenAt?.toISOString() ?? null,
      last_heartbeat_at: machine.lastHeartbeatAt?.toISOString() ?? null,
      last_disconnect_at: machine.lastDisconnectAt?.toISOString() ?? null,
      snapshot: this.toSnapshot(snapshot),
      last_location: this.toLocation(lastLocation),
      active_sales_assignment: activeAssignment
        ? {
            sales_user_id: activeAssignment.salesUserId,
            sales_display_name: activeAssignment.salesUser.displayName,
            sales_email: activeAssignment.salesUser.email,
            sales_phone_e164: activeAssignment.salesUser.phoneE164,
            assigned_at: activeAssignment.assignedAt.toISOString()
          }
        : null,
      active_merchant_assignment: this.toActiveMerchantAssignment(activeMerchantAssignment)
    };
  }

  private toMachineDetails(machine: Machine) {
    return {
      id: machine.id,
      machine_code: machine.machineCode,
      mqtt_client_id: machine.mqttClientId,
      status: machine.status,
      connection_state: machine.connectionState,
      capacity: machine.capacity,
      stock_current: machine.stockCurrent,
      battery_mv: machine.batteryMv,
      battery_pct: machine.batteryPct,
      firmware_version: machine.firmwareVersion,
      sim_iccid: machine.simIccid,
      hardware_model: machine.hardwareModel,
      board_variant: machine.boardVariant,
      heartbeat_interval_sec: machine.heartbeatIntervalSec,
      last_seen_at: machine.lastSeenAt?.toISOString() ?? null,
      last_heartbeat_at: machine.lastHeartbeatAt?.toISOString() ?? null,
      last_disconnect_at: machine.lastDisconnectAt?.toISOString() ?? null,
      created_at: machine.createdAt.toISOString(),
      updated_at: machine.updatedAt.toISOString()
    };
  }

  private toSnapshot(snapshot: MachineStateSnapshot | null) {
    if (!snapshot) {
      return null;
    }
    return {
      machine_id: snapshot.machineId,
      online: snapshot.online,
      connection_state: snapshot.connectionState,
      battery_mv: snapshot.batteryMv,
      battery_pct: snapshot.batteryPct,
      rssi: snapshot.rssi,
      stock_current: snapshot.stockCurrent,
      counter_total: snapshot.counterTotal,
      counter_session: snapshot.counterSession,
      screen_awake: snapshot.screenAwake,
      proximity_active: snapshot.proximityActive,
      gps_lat: snapshot.gpsLat,
      gps_lon: snapshot.gpsLon,
      gps_accuracy_m: snapshot.gpsAccuracyM,
      gps_fix_at: snapshot.gpsFixAt?.toISOString() ?? null,
      google_maps_url: snapshot.mapsUrl,
      heartbeat_interval_sec: snapshot.heartbeatIntervalSec,
      connection_score: snapshot.connectionScore,
      last_event_ts: snapshot.lastEventTs.toISOString(),
      updated_at: snapshot.updatedAt.toISOString()
    };
  }

  private toLocation(location: MachineLocationHistory | null) {
    if (!location) {
      return null;
    }
    return {
      lat: location.lat,
      lon: location.lon,
      accuracy_m: location.accuracyM,
      source: location.source,
      fix_ts: location.eventTs.toISOString(),
      google_maps_url: this.mapsUrl(location.lat, location.lon)
    };
  }

  private toMachineEvent(event: {
    id: bigint;
    machineId: string;
    eventId: string;
    eventTs: Date;
    ingestedAt: Date;
    eventType: string;
    schemaVersion: string | null;
    seq: number | null;
    qos: number;
    payload: Prisma.JsonValue;
  }) {
    return {
      id: String(event.id),
      machine_id: event.machineId,
      event_id: event.eventId,
      event_ts: event.eventTs.toISOString(),
      ingested_at: event.ingestedAt.toISOString(),
      event_type: event.eventType,
      schema_version: event.schemaVersion,
      seq: event.seq,
      qos: event.qos,
      payload: event.payload
    };
  }

  private toConnectivityEvent(event: MachineConnectivityEvent) {
    return {
      id: String(event.id),
      machine_id: event.machineId,
      from_state: event.fromState,
      to_state: event.toState,
      reason: event.reason,
      occurred_at: event.occurredAt.toISOString()
    };
  }

  private mapsUrl(lat: number, lon: number): string {
    return `https://maps.google.com/?q=${lat},${lon}`;
  }

  private toOpsUserSummary(user: {
    id: string;
    email: string | null;
    phoneE164: string;
    displayName: string | null;
    status: UserStatus;
    role: Role;
    mustChangePassword: boolean;
    createdAt: Date;
    updatedAt: Date;
    lastLoginAt: Date | null;
  }) {
    return {
      id: user.id,
      role: user.role,
      email: user.email,
      phone_e164: user.phoneE164,
      display_name: user.displayName,
      status: user.status,
      must_change_password: user.mustChangePassword,
      created_at: user.createdAt.toISOString(),
      updated_at: user.updatedAt.toISOString(),
      last_login_at: user.lastLoginAt?.toISOString() ?? null
    };
  }

  private toMerchantSummary(merchant: {
    id: string;
    userId: string;
    branchName: string;
    branchCode: string;
    addressText: string | null;
    balanceMinor: number;
    status: UserStatus;
    createdAt: Date;
    updatedAt: Date;
    user: {
      id: string;
      email: string | null;
      phoneE164: string;
      displayName: string | null;
      status: UserStatus;
      mustChangePassword: boolean;
    };
  }) {
    return {
      id: merchant.id,
      user_id: merchant.userId,
      email: merchant.user.email,
      phone_e164: merchant.user.phoneE164,
      display_name: merchant.user.displayName,
      branch_name: merchant.branchName,
      branch_code: merchant.branchCode,
      address_text: merchant.addressText,
      balance_minor: merchant.balanceMinor,
      status: merchant.status,
      user_status: merchant.user.status,
      must_change_password: merchant.user.mustChangePassword,
      created_at: merchant.createdAt.toISOString(),
      updated_at: merchant.updatedAt.toISOString()
    };
  }

  private normalizeOpsEmail(email: string): string {
    return email.trim().toLowerCase();
  }

  private normalizeWrapperCodes(codes: string[]): string[] {
    const normalized = codes.map((item) => item.trim());
    if (normalized.some((item) => item.length === 0)) {
      throw new BadRequestException({
        code: ERROR_CODES.validation,
        message: "Wrapper code value is empty"
      });
    }

    const unique = new Set<string>();
    for (const code of normalized) {
      if (unique.has(code)) {
        throw new BadRequestException({
          code: ERROR_CODES.validation,
          message: "Duplicate wrapper code in request payload"
        });
      }
      unique.add(code);
    }
    return normalized;
  }

  private async assertUniqueOpsIdentity(input: {
    email?: string;
    phone_e164?: string;
    exclude_user_id?: string;
  }): Promise<void> {
    const clauses: Prisma.UserWhereInput[] = [];
    if (input.email) {
      clauses.push({ email: input.email });
    }
    if (input.phone_e164) {
      clauses.push({ phoneE164: input.phone_e164 });
    }
    if (clauses.length === 0) {
      return;
    }

    const existing = await this.prisma.user.findFirst({
      where: {
        OR: clauses,
        ...(input.exclude_user_id ? { id: { not: input.exclude_user_id } } : {})
      }
    });

    if (!existing) {
      return;
    }
    throw new BadRequestException({
      code: ERROR_CODES.validation,
      message: "Email or phone is already in use"
    });
  }

  private async requireMachineAssignment(machineId: string, salesUserId: string): Promise<void> {
    const assignment = await this.prisma.machineSalesAssignment.findFirst({
      where: {
        machineId,
        salesUserId,
        unassignedAt: null
      }
    });
    if (!assignment) {
      throw new ForbiddenException({
        code: ERROR_CODES.forbidden,
        message: "Sales user is not assigned to this machine"
      });
    }
  }

  private async getTokenByRaw(rawToken: string) {
    const tokenHash = sha256(rawToken.trim());
    const token = await this.prisma.customerRedeemToken.findUnique({
      where: { tokenHash },
      include: {
        reward: true,
        customer: true
      }
    });
    if (!token) {
      throw new BadRequestException({
        code: ERROR_CODES.tokenInvalid,
        message: "Invalid token"
      });
    }
    if (token.status === RedeemTokenStatus.ACTIVE && token.expiresAt.getTime() <= Date.now()) {
      await this.prisma.customerRedeemToken.update({
        where: { id: token.id },
        data: { status: RedeemTokenStatus.EXPIRED }
      });
      throw new BadRequestException({
        code: ERROR_CODES.tokenExpired,
        message: "Token expired"
      });
    }
    return token;
  }

  private async invalidateOpsPolicyCache(userId: string): Promise<void> {
    await this.redis.client.del(`ops:policy:${userId}`);
  }

  private toActiveMerchantAssignment(
    assignment: {
      merchantId: string;
      assignedAt: Date;
      merchant: {
        branchName: string;
        addressText: string | null;
        user: {
          displayName: string | null;
          phoneE164: string;
        };
      };
    } | null
  ) {
    if (!assignment) {
      return null;
    }
    return {
      merchant_id: assignment.merchantId,
      merchant_display_name: assignment.merchant.user.displayName,
      merchant_phone_e164: assignment.merchant.user.phoneE164,
      merchant_address_text: assignment.merchant.addressText,
      branch_name: assignment.merchant.branchName,
      assigned_at: assignment.assignedAt.toISOString()
    };
  }
}

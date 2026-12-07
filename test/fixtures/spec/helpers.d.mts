// Types for the copied reference helpers (helpers.mjs).
import type { ValidateFunction } from "ajv";
export function readJson(path: string): any;
export function newAjv(): { compile(schema: unknown): ValidateFunction; errorsText(errors?: unknown): string; addKeyword(keyword: string): unknown };
export function errorsOf(validate: ValidateFunction): string;
export function configSchemaChecks(schema: unknown): string[];
export function requirementsChecks(req: unknown, configSchema?: unknown): string[];
export function permissionsBitfield(names?: string[]): string;
export const DISCORD_PERMISSION_BITS: Readonly<Record<string, number>>;

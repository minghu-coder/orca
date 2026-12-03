import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const BotTemplatesList = lazyZodSchema(() => z.object({}))

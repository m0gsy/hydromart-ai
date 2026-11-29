// A built agent whose feature switch is blank cannot run: the Team page says so and no weekly target is proposed for it.
import { adsOn } from '@/lib/ads/rules';
import { assistReady } from '@/lib/assist/switches';

export const featureOff = (agentId: string): boolean => (agentId === 'iklan' ? !adsOn() : agentId === 'cs-faq' || agentId === 'sales-asisten' ? !assistReady() : false);

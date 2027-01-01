export interface AIProviderPartnerDefinition {
  key: string;
  labelKey: string;
  benefitKey: string;
  descriptionKey: string;
  logoSrc: string;
  url: string;
  baseUrl: string;
  endpointDisplay: string;
  promoCode?: string;
}

export const AI_PROVIDER_PARTNERS: readonly AIProviderPartnerDefinition[] = [
  {
    key: 'hualong',
    labelKey: 'app.about.project.hualong.title',
    benefitKey: 'ai_settings.provider.partner.hualong.benefit',
    descriptionKey: 'ai_settings.provider.partner.hualong.description',
    logoSrc: '/sponsors/hualong-icon.png',
    url: 'https://gonavi.hualong.online/',
    baseUrl: 'https://api.hualong.online/v1',
    endpointDisplay: 'api.hualong.online/v1',
    promoCode: 'GONAVI&HUALONG',
  },
  {
    key: 'a6api',
    labelKey: 'ai_settings.provider.partner.a6api.title',
    benefitKey: 'ai_settings.provider.partner.a6api.benefit',
    descriptionKey: 'ai_settings.provider.partner.a6api.description',
    logoSrc: '/sponsors/a6api-icon.png',
    url: 'https://a6api.ai/?auth=register&aff=oGEr',
    baseUrl: 'https://a6api.cc/v1',
    endpointDisplay: 'a6api.cc/v1',
  },
];

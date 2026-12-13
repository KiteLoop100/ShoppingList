import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "next-intl/server";
import { notFound } from "next/navigation";
import { routing } from "@/lib/i18n/routing";
import { CurrentCountryProvider } from "@/lib/current-country-context";
import { ProductsProvider } from "@/lib/products-context";
import { CompetitorProductsProvider } from "@/lib/competitor-products/competitor-products-context";
import { AuthProvider } from "@/lib/auth/auth-context";
import { AuthRedirect } from "@/components/auth/auth-redirect";
import { AppShell } from "@/components/layout/app-shell";

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: { locale: string };
}) {
  const { locale } = params;
  if (!routing.locales.includes(locale as "de" | "en")) {
    notFound();
  }
  const messages = await getMessages();
  return (
    <NextIntlClientProvider locale={locale} messages={messages}>
      <AuthProvider>
        <AuthRedirect />
        <CurrentCountryProvider>
          <ProductsProvider>
            <CompetitorProductsProvider>
              <AppShell>{children}</AppShell>
            </CompetitorProductsProvider>
          </ProductsProvider>
        </CurrentCountryProvider>
      </AuthProvider>
    </NextIntlClientProvider>
  );
}

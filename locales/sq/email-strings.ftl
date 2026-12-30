# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.


## Email headers

email-header-button-sign-in = Hyni

## Email footers

email-footer-support-heading = Pyetje rreth { -brand-mozilla-monitor }?
email-footer-support-content = Për ndihmë, vizitoni <support-link>Qendrën tonë të Asistencës</support-link>
email-footer-trigger-transactional = Këtë email po e merrni si pajtimtar i { -brand-mozilla-monitor }.
email-footer-reason-subscriber = Po e merrni këtë email të automatizuar si një pajtimtar i { -brand-mozilla-monitor }-it. Nëse e morët gabimisht, s’duhet ndonjë veprim. Për më tepër informacion, ju lutemi, vizitoni <support-link>Asistencën e { -brand-mozilla }-s</support-link>.
email-footer-reason-subscriber-one-time = Këtë email të automatizuar, njësh, e morët ngaqë jeni pajtuar te { -brand-monitor-plus }. S’do të merrni email-e të mëtejshëm si ky. Për më tepër informacion, ju lutemi, vizitoni <support-link>Asistencën e { -brand-mozilla }-s</support-link>.
# Variables:
#    $support_link (string) - The URL the user can visit for support, e.g. "https://support.mozilla.org"
email-footer-support-content-plain =
    Për ndihmë, vizitoni Qendrën tonë të Asistencës:
    { $support_link }
# Variables:
#   $hibp_link (string) - URL to Have I Been Pwned, e.g. "https://haveibeenpwned.com".
email-footer-source-hibp-plain = Të dhëna cenimi të furnizura nga { -brand-HIBP }: { $hibp_link }
email-footer-source-hibp = Të dhëna cenimesh furnizuar nga <hibp-link>{ -brand-HIBP }</hibp-link>
email-footer-logo-mozilla-alt = { -brand-mozilla }
email-footer-meta-privacy-notice = Privatësi
email-unsubscribe-link = <link_to_unsub>Shpajtohuni</link_to_unsub>
# Variables:
#   $unsub_link (string) - URL to the unsubscribe page, e.g. "https://monitor.mozilla.org/unsubscribe/...".
email-unsubscribe-link-plain = Shpajtohuni: { $unsub_link }
# Firefox Relay is a product name and should not be translated.
-product-name-relay = Firefox Relay
# Mozilla VPN is a product name and should not be translated.
-product-name-vpn = Mozilla VPN
# Button text
verify-email-cta = Verifikoni Email
# Headline of verification email
email-link-expires = Kjo lidhje skadon pas 24 orësh

##

# Subject line of email
email-subject-found-breaches = { -product-name } i gjeti të dhënat tuaja në këto cenime
# Subject line of email
email-subject-no-breaches = { -product-name } s’gjeti cenime të ditura
# Subject line of email
email-subject-verify = Verifikoni email-in tuaj për { -product-name }
fxm-warns-you-no-breaches =
    { -product-name } ju sinjalizon rreth shkeljesh të dhënash që prekin të dhëna tuajat personale. 
    Deri këtu, s’janë gjetur shkelje. Do t’ju dërgojmë një sinjalizim, nëse një adresat tuaja email shfaqet në një shkelje të re.

## 2022 email template. HTML tags should not be translated, e.g. `<a>`

# Have I Been Pwned attribution
# Variables:
#   $hibp-link-attr (String) - Link to Have I Been Pwned
email-2022-hibp-attribution = Të dhëna cenimesh sjellë nga <a { $hibp-link-attr }>{ -brand-HIBP }</a>

## Verification email

email-verify-heading = Ruani të dhënat tuaja, duke filluar që tani
email-verify-simply-click = Thjesht klikoni mbi lidhjen më poshtë që të përfundojë verifikimi i llogarisë tuaj.

## Breach report

email-breach-summary = Ja përmbledhja për cenimin e të dhënave tuaja
# Variables:
#   $email-address (string) - Email address, bolded
email-breach-detected = Përfundime kërkimesh për llogarinë tuaj { $email-address } kanë pikasur se email-i juaj mund të jetë ekspozuar. Rekomandojmë që të veproni që tani për ta zgjidhur këtë cenim.
email-dashboard-cta = Kaloni te Pulti

## Breach alert email

email-breach-alert-all-subject = U zbulua cenim i ri të dhënash
email-breach-alert-all-preview = Do t’ju udhëheqim nëpër hapat se si ta ndreqni.
email-breach-alert-all-hero-heading = Jeni përfshirë në një cenim të ri të dhënash
email-breach-alert-all-hero-subheading = Mos u merakosni, mund t’ju ndihmojmë ta zgjidhni këtë ekspozim
email-breach-alert-all-lead = { -brand-mozilla-monitor } zbuloi cenimin vijues të të dhënave që përfshin hollësi tuajat personale:
email-breach-alert-all-source-title = Burim cenimi:
email-breach-alert-all-data-points-title = Të dhënat tuaja të ekspozuara:
email-breach-alert-all-next-steps-lead = Do t’ju udhëheqim hap pas hapi se si ta zgjidhni këtë cenim të dhënash.
email-breach-alert-all-next-steps-cta-label = Le t’ia fillojmë
email-breach-alert-all-next-steps-button-dashboard = Kaloni te Pulti

## Breach alert redesigned strings

# $company-name is the name of the company/site that was breached.
email-breach-alert-all-hero-heading-1 = Hollësi shkeljeje të dhënash të { $company-name }
# $company-name is the name of the company/site that was breached.
# $breach-date is the date of the breach.
email-breach-alert-all-lead-1 = { -brand-mozilla-monitor } gjeti hollësi tuajat në një shkelje të dhënash të { $company-name } më { $breach-date }. Po e merrni këtë sinjalizim ngaqë jeni regjistruar për <link_to_settings>njoftime shkeljesh</link_to_settings>.
email-breach-alert-all-source-title-1 = Hollësi shkeljeje
email-breach-alert-company = Shoqëri:
email-breach-alert-date-of-breach = Datë e shkeljes:
email-breach-alert-info-exposed = Informacion i juaji i ekspozuar:
email-breach-alert-next-steps = Hapat pasues
email-breach-alert-next-steps-description = <sign_in_link>Bëni hyrjen</sign_in_link> te pulti juaj { -brand-mozilla-monitor }.  Do t’ju udhëheqim përmes hapave të nevojshëm për ta zgjidhur.
email-breach-alert-all-next-steps-button-resolve-breach-on-dashboard = Zgjidheni shkeljen te pulti
email-breach-alert-faqs-title = PBR
email-breach-alert-faq-qn-1 = Pse më erdhi kjo?
email-breach-alert-faq-ans-1 = Jeni regjistruar për sinjalizime shkeljesh të dhënash. <link_to_settings>Përditësoni parapëlqimet tuaja</link_to_settings> kurdo, te rregullimet.
email-breach-alert-faq-qn-2 = Pse s’e njoh këtë shoqëri apo sajt?
email-breach-alert-faq-ans-2 = Mund të ketë ndërruar pronësi ose emër, mund të lidhet me një llogari të vjetër, ose një që qe krijuar për ju, ose të vijë nga një listë blerjesh me hollësi personale të ekspozuara.
email-breach-alert-faq-qn-3 = Ç’është një sinjalizim shkeljesh të dhënash?
email-breach-alert-faq-ans-3 = Një njoftim që dërgon { -brand-mozilla-monitor }, kur hollësi personale që vëzhgohen për ju ekspozohen, vidhen, ose kopjohen pa leje.
email-breach-alert-faq-qn-4 = Ç’është { -brand-mozilla-monitor }?
email-breach-alert-faq-ans-4 = Një shërbim falas njoftimi shkeljesh të dhënash, që ju sinjalizon nëse llogaritë tuaja internetore janë përfshirë në një shkelje të dhënash.

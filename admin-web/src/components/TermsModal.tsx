import { ShieldCheck, X } from 'lucide-react';

interface TermsModalProps {
  open: boolean;
  termsVersion?: string;
  onClose: () => void;
  onAccept?: () => void;
}

export function TermsModal({
  open,
  termsVersion = '2026-12-v1',
  onClose,
  onAccept,
}: TermsModalProps) {
  if (!open) return null;

  return (
    <div
      className="pa-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="terms-modal-title"
    >
      <div className="pa-modal-card pa-modal-lg">
        <div className="pa-modal-header">
          <div className="pa-modal-title-row">
            <span className="pa-icon-badge pa-icon-indigo">
              <ShieldCheck size={20} />
            </span>
            <div>
              <h2 id="terms-modal-title">Términos y Condiciones — PagoAlert</h2>
              <p className="pa-muted">Versión piloto ({termsVersion}) · Diciembre 2026</p>
            </div>
          </div>
          <button
            type="button"
            className="pa-btn-icon"
            onClick={onClose}
            aria-label="Cerrar términos y condiciones"
          >
            <X size={20} />
          </button>
        </div>

        <div className="pa-terms-body">
          <div className="pa-callout pa-callout-info">
            <strong>Aviso de uso piloto:</strong> Este servicio se encuentra en fase piloto y de
            prueba. Lee estos términos brevemente antes de crear tu cuenta.
          </div>

          <section>
            <h3>1. ¿Qué hace PagoAlert?</h3>
            <p>
              PagoAlert es una herramienta de apoyo para negocios que permite leer{' '}
              <strong>de forma local</strong> en el celular principal del dueño únicamente las{' '}
              <strong>notificaciones de cobro recibidas</strong> de Yape, Plin y aplicaciones
              bancarias permitidas, con el fin de mostrarlas y anunciarlas en voz alta en el panel
              del dueño y en las cajas vinculadas.
            </p>
            <p>
              PagoAlert <strong>no</strong> es una billetera digital ni un banco: no accede a tu
              saldo, claves bancarias, contactos, fotos ni mensajes personales, y{' '}
              <strong>no puede realizar pagos, transferencias ni retiros</strong>.
            </p>
          </section>

          <section>
            <h3>2. Privacidad y código de seguridad</h3>
            <p>
              Solo procesamos los datos mínimos de cada notificación de cobro (billetera/banco,
              monto, nombre del remitente si aparece y fecha/hora) para entregar tus alertas y
              resúmenes.
            </p>
            <p>
              Cuando activas la opción de mostrar el{' '}
              <strong>código de seguridad de Yape (3 dígitos)</strong>, este dato se muestra
              únicamente de forma <strong>visual y temporal</strong> para facilitar tu validación en
              mostrador: <strong>nunca se lee en voz alta ni se guarda de forma permanente</strong>{' '}
              en nuestros servidores.
            </p>
          </section>

          <section>
            <h3>3. Responsabilidad del usuario y del dueño del negocio</h3>
            <ul>
              <li>
                Proteger tu correo, contraseña, PIN de seguridad y el acceso físico al celular
                principal.
              </li>
              <li>
                Compartir códigos de vinculación solo con personal de confianza y{' '}
                <strong>revocar de inmediato</strong> el acceso de cualquier trabajador que deje de
                laborar.
              </li>
              <li>
                <strong>Verificar siempre en la aplicación oficial</strong> de Yape, Plin o tu banco
                ante cualquier cobro de monto alto, captura dudosa o discrepancia. PagoAlert no
                reemplaza la confirmación oficial de tu entidad financiera.
              </li>
            </ul>
          </section>

          <section>
            <h3>4. Disponibilidad del servicio piloto</h3>
            <p>
              Al tratarse de una <strong>versión piloto/prueba</strong>, PagoAlert se ofrece{' '}
              <em>«tal cual»</em> y bajo un criterio de <strong>mejor esfuerzo</strong>. El envío y
              la voz de las alertas dependen de factores externos como la señal de internet, el
              ahorro de batería del celular, permisos del sistema operativo y el formato de las
              notificaciones de cada banco o billetera.
            </p>
          </section>

          <section>
            <h3>5. Suspensión por uso indebido o falta de plan</h3>
            <p>
              Podemos pausar o suspender temporalmente o de forma definitiva una cuenta o equipo
              vinculado en caso de uso indebido o fraudulento, incumplimiento de estos términos o
              vencimiento del plan contratado.
            </p>
          </section>

          <section>
            <h3>6. Contacto y actualizaciones</h3>
            <p>
              Para soporte piloto, dudas o solicitudes sobre tu cuenta y tus datos, escríbenos al
              canal de soporte indicado por tu operador o a <strong>soporte@pagoalert.pe</strong>.
            </p>
          </section>
        </div>

        <div className="pa-modal-footer">
          <span className="pa-caption">Versión piloto {termsVersion} · PagoAlert</span>
          <div className="pa-row-actions">
            {onAccept ? (
              <>
                <button type="button" className="pa-btn pa-btn-secondary" onClick={onClose}>
                  Cerrar
                </button>
                <button
                  type="button"
                  className="pa-btn pa-btn-primary"
                  onClick={() => {
                    onAccept();
                    onClose();
                  }}
                >
                  Aceptar y continuar
                </button>
              </>
            ) : (
              <button type="button" className="pa-btn pa-btn-primary" onClick={onClose}>
                Entendido
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

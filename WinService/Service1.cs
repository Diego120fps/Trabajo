using System.ServiceProcess;

namespace WinService
{
    public partial class Service1 : ServiceBase
    {
        public Service1()
        {
            InitializeComponent();
        }

        protected override void OnStart(string[] args)
        {
            Log.Info("Servicio iniciado");
            ScheduleService.Start();
        }

        protected override void OnStop()
        {
            ScheduleService.Stop();
            Log.Info("Servicio detenido");
        }
    }
}

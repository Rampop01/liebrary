import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";

const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy } = hre.deployments;
  const d = await deploy("Liebrary", { from: deployer, log: true });
  console.log(`Liebrary contract: `, d.address);
};
export default func;
func.id = "deploy_liebrary";
func.tags = ["Liebrary"];
